use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::{SecondsFormat, Utc};
use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue},
    multipart::{Form, Part},
    redirect::Policy,
    Method, Url,
};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::Semaphore;

use crate::models::{
    AiConfig, AuthConfig, Collection, HistoryEntry, LatencyStats, LoadTestConfig, LoadTestReport,
    LoadTestTarget, LoadTestTargetReport, MultipartField, RequestConfig, ResponseData, SavedFile,
};

const HISTORY_LIMIT: usize = 100;
const MAX_BODY_BYTES: usize = 5 * 1024 * 1024;
const MAX_BINARY_PREVIEW_BYTES: usize = 8 * 1024;
const MAX_UPLOAD_FILE_BYTES: usize = 20 * 1024 * 1024;
const MAX_UPLOAD_TOTAL_BYTES: usize = 32 * 1024 * 1024;
const MAX_FORM_FIELDS: usize = 100;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const AI_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_LOAD_TARGETS: usize = 20;
const MAX_LOAD_CONCURRENCY: usize = 100;
const MAX_LOAD_ITERATIONS: usize = 500;

/// Process-wide cancel flag for an in-flight load test.
#[derive(Default)]
pub struct LoadTestControl {
    pub running: Arc<AtomicBool>,
}

fn data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("pulse-api-studio"))
}

fn data_path(app: &AppHandle, name: &str) -> PathBuf {
    data_dir(app).join(name)
}

fn read_json<T: serde::de::DeserializeOwned>(app: &AppHandle, name: &str) -> Vec<T> {
    fs::read_to_string(data_path(app, name))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<T>>(&text).ok())
        .unwrap_or_default()
}

fn write_json<T: Serialize>(app: &AppHandle, name: &str, data: &[T]) -> Result<(), String> {
    let dir = data_dir(app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(dir.join(name), text).map_err(|e| e.to_string())
}

pub(crate) fn read_json_object<T: DeserializeOwned + Default>(app: &AppHandle, name: &str) -> T {
    fs::read_to_string(data_path(app, name))
        .ok()
        .and_then(|text| serde_json::from_str::<T>(&text).ok())
        .unwrap_or_default()
}

pub(crate) fn write_json_object<T: Serialize>(app: &AppHandle, name: &str, data: &T) -> Result<(), String> {
    let dir = data_dir(app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(dir.join(name), text).map_err(|e| e.to_string())
}

/// One-time migration of data written by the previous Electron version.
pub fn migrate_legacy_data(app: &AppHandle) {
    let Ok(appdata) = std::env::var("APPDATA") else { return };
    let legacy = PathBuf::from(appdata).join("pulse-api-studio");
    for name in ["history.json", "collections.json"] {
        let src = legacy.join(name);
        let dst = data_path(app, name);
        if src.exists() && !dst.exists() {
            let _ = fs::copy(src, dst);
        }
    }
}

pub(crate) fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn uid() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(Utc::now().timestamp_nanos_opt().unwrap_or_default() as u64);
    format!("{}-{:x}", Utc::now().timestamp_millis(), hasher.finish() & 0xffffff)
}

pub(crate) fn build_url(raw: &str, params: &[crate::models::KeyValueRow]) -> Result<Url, String> {
    let mut url = Url::parse(raw.trim()).map_err(|e| e.to_string())?;
    {
        let mut query = url.query_pairs_mut();
        for row in params {
            if row.enabled && !row.key.is_empty() {
                query.append_pair(&row.key, &row.value);
            }
        }
    }
    Ok(url)
}

/// Strip attachment binary payloads before writing history or collections:
/// metadata (name, MIME, size) stays so the user can re-pick the file, while
/// large/private file bytes never land in JSON on disk.
pub(crate) fn sanitize_config(config: &RequestConfig) -> RequestConfig {
    let mut safe = config.clone();
    for field in &mut safe.form_data {
        field.file_base64.clear();
    }
    safe
}

pub(crate) fn build_headers(config: &RequestConfig) -> HeaderMap {
    let mut headers = HeaderMap::new();
    let multipart = config.body_mode == "form-data";
    for row in &config.headers {
        if row.enabled && !row.key.is_empty() {
            // reqwest must generate multipart/form-data with the correct boundary.
            if multipart && row.key.trim().eq_ignore_ascii_case("content-type") {
                continue;
            }
            if let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(row.key.as_bytes()),
                HeaderValue::from_bytes(row.value.as_bytes()),
            ) {
                headers.insert(name, value);
            }
        }
    }
    let has_content_type = headers
        .keys()
        .any(|k| k.as_str().eq_ignore_ascii_case("content-type"));
    if !has_content_type {
        let content_type = match config.body_mode.as_str() {
            "json" => Some("application/json"),
            "form" => Some("application/x-www-form-urlencoded"),
            "text" => Some("text/plain"),
            _ => None,
        };
        if let Some(value) = content_type {
            headers.insert("content-type", HeaderValue::from_static(value));
        }
    }
    headers
}

fn build_multipart_form(fields: &[MultipartField]) -> Result<Form, String> {
    if fields.len() > MAX_FORM_FIELDS {
        return Err(format!("表单字段最多 {} 项", MAX_FORM_FIELDS));
    }
    let mut form = Form::new();
    let mut total_bytes = 0usize;
    for field in fields {
        if !field.enabled || field.key.trim().is_empty() {
            continue;
        }
        let part = if field.field_type == "file" {
            let raw = BASE64
                .decode(field.file_base64.trim())
                .map_err(|_| format!("附件「{}」内容不是有效的 Base64 数据", field.key))?;
            if raw.len() > MAX_UPLOAD_FILE_BYTES {
                return Err(format!(
                    "附件「{}」超过单文件 {} MB 上限（当前 {:.2} MB）",
                    field.key,
                    MAX_UPLOAD_FILE_BYTES / 1024 / 1024,
                    raw.len() as f64 / 1024.0 / 1024.0
                ));
            }
            total_bytes += raw.len();
            if total_bytes > MAX_UPLOAD_TOTAL_BYTES {
                return Err(format!(
                    "附件总大小超过 {} MB 上限",
                    MAX_UPLOAD_TOTAL_BYTES / 1024 / 1024
                ));
            }
            let mime = if field.file_mime.trim().is_empty() {
                "application/octet-stream"
            } else {
                field.file_mime.trim()
            };
            let name = if field.file_name.trim().is_empty() {
                "attachment"
            } else {
                field.file_name.trim()
            };
            Part::bytes(raw)
                .file_name(name.to_string())
                .mime_str(mime)
                .map_err(|_| format!("附件「{}」的 MIME 类型无效：{}", field.key, mime))?
        } else {
            Part::text(field.value.clone())
        };
        form = form.part(field.key.trim().to_string(), part);
    }
    Ok(form)
}

pub(crate) fn build_request(
    client: &reqwest::Client,
    config: &RequestConfig,
) -> Result<reqwest::RequestBuilder, String> {
    let mut url = build_url(&config.url, &config.params)?;
    let mut headers = build_headers(config);
    apply_auth(&mut url, &mut headers, &config.auth);

    let method = Method::from_bytes(config.method.trim().to_uppercase().as_bytes())
        .unwrap_or(Method::GET);
    let mut request = client.request(method.clone(), url).headers(headers);

    if method != Method::GET && method != Method::HEAD && config.body_mode != "none" {
        if config.body_mode == "form-data" {
            let form = build_multipart_form(&config.form_data)?;
            request = request.multipart(form);
        } else {
            request = request.body(config.body.clone());
        }
    }
    Ok(request)
}

/// Inject a static credential. Multi-step handshakes are out of scope.
pub(crate) fn apply_auth(url: &mut Url, headers: &mut HeaderMap, auth: &AuthConfig) {
    match auth.auth_type.as_str() {
        "apikey" => {
            let name = auth.api_key_name.trim();
            if name.is_empty() { return; }
            let value = auth.api_key_value.as_str();
            if auth.api_key_in == "query" {
                url.query_pairs_mut().append_pair(name, value);
            } else if let (Ok(k), Ok(v)) = (
                HeaderName::from_bytes(name.as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            ) {
                headers.insert(k, v);
            }
        }
        "basic" => {
            let cred = format!("{}:{}", auth.username, auth.password);
            let header = format!("Basic {}", BASE64.encode(cred));
            if let Ok(v) = HeaderValue::from_str(&header) {
                headers.insert("authorization", v);
            }
        }
        "bearer" | "jwt" | "oauth2" => {
            let token = auth.token.trim();
            if !token.is_empty() {
                if let Ok(v) = HeaderValue::from_str(&format!("Bearer {}", token)) {
                    headers.insert("authorization", v);
                }
            }
        }
        _ => {}
    }
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .redirect(Policy::limited(10))
        .pool_max_idle_per_host(MAX_LOAD_CONCURRENCY)
        .build()
        .map_err(|e| e.to_string())
}

fn header_value<'a>(headers: &'a HashMap<String, String>, name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

/// Lowercased MIME type without parameters, e.g. `image/png`.
fn content_type_of(headers: &HashMap<String, String>) -> String {
    header_value(headers, "content-type")
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

/// MIME types that should be rendered as text instead of a binary attachment.
fn is_textual_mime(mime: &str) -> bool {
    let mime = mime.trim().to_ascii_lowercase();
    if mime.is_empty() || mime.starts_with("text/") {
        return true;
    }
    matches!(
        mime.as_str(),
        "application/json"
            | "application/xml"
            | "application/javascript"
            | "application/ecmascript"
            | "application/x-www-form-urlencoded"
            | "application/graphql"
            | "application/yaml"
            | "application/x-yaml"
            | "application/x-ndjson"
            | "application/ld+json"
            | "application/problem+json"
            | "application/vnd.api+json"
            | "image/svg+xml"
    ) || mime.ends_with("+json")
        || mime.ends_with("+xml")
}

/// UTF-8 text heuristic for responses without a useful Content-Type.
fn looks_like_text(bytes: &[u8]) -> bool {
    !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok()
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(value) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Extract a file name from a Content-Disposition header (RFC 6266).
fn parse_content_disposition_filename(disposition: &str) -> Option<String> {
    let star = disposition.find("filename*=").and_then(|start| {
        let rest = &disposition[start + "filename*=".len()..];
        let raw = rest.split(';').next()?.trim().trim_matches('"');
        let encoded = raw.split_once("''").map(|(_, value)| value).unwrap_or(raw);
        Some(percent_decode(encoded))
    });
    if let Some(name) = star {
        if !name.trim().is_empty() {
            return Some(name);
        }
    }
    disposition
        .find("filename=")
        .map(|start| {
            let rest = &disposition[start + "filename=".len()..];
            rest.split(';')
                .next()
                .unwrap_or("")
                .trim()
                .trim_matches('"')
                .to_string()
        })
        .filter(|name| !name.trim().is_empty())
}

/// Keep only the last path segment so a server-provided name can never escape
/// the directory chosen in the save dialog.
fn sanitize_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return String::new();
    }
    trimmed.chars().take(120).collect()
}

/// Extensions belonging to a MIME type (first entry is the default). Unknown or
/// generic types return `None` so an existing extension can be preserved.
fn known_extensions_for_mime(mime: &str) -> Option<&'static [&'static str]> {
    let list: &'static [&'static str] = match mime {
        "image/png" => &["png"],
        "image/jpeg" => &["jpg", "jpeg"],
        "image/gif" => &["gif"],
        "image/webp" => &["webp"],
        "image/bmp" => &["bmp"],
        "image/tiff" => &["tiff", "tif"],
        "image/avif" => &["avif"],
        "image/heic" => &["heic"],
        "image/x-icon" | "image/vnd.microsoft.icon" => &["ico"],
        "application/pdf" => &["pdf"],
        "application/zip" | "application/x-zip-compressed" => &["zip"],
        "application/gzip" | "application/x-gzip" => &["gz"],
        "application/x-tar" => &["tar"],
        "application/x-7z-compressed" => &["7z"],
        "application/vnd.rar" | "application/x-rar-compressed" | "application/x-rar" => &["rar"],
        "application/msword" => &["doc"],
        "application/vnd.ms-excel" => &["xls"],
        "application/vnd.ms-powerpoint" => &["ppt"],
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => &["docx"],
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => &["xlsx"],
        "application/vnd.openxmlformats-officedocument.presentationml.presentation" => &["pptx"],
        "application/rtf" => &["rtf"],
        "application/vnd.android.package-archive" => &["apk"],
        "application/wasm" => &["wasm"],
        "audio/mpeg" => &["mp3"],
        "audio/wav" | "audio/x-wav" => &["wav"],
        "audio/ogg" => &["ogg"],
        "audio/flac" => &["flac"],
        "audio/mp4" | "audio/x-m4a" => &["m4a"],
        "video/mp4" => &["mp4"],
        "video/webm" => &["webm"],
        "video/quicktime" => &["mov"],
        "video/x-msvideo" => &["avi"],
        "font/woff" => &["woff"],
        "font/woff2" => &["woff2"],
        "font/ttf" => &["ttf"],
        "font/otf" => &["otf"],
        _ => return None,
    };
    Some(list)
}

fn extension_for_mime(mime: &str) -> &'static str {
    known_extensions_for_mime(mime)
        .and_then(|list| list.first())
        .copied()
        .unwrap_or("bin")
}

/// Split `report.pdf` into (`report`, `pdf`). A trailing dot only counts as an
/// extension when it is not leading and the suffix looks like one (1-10 ASCII
/// alphanumerics containing at least one letter), so names such as `v1.2` or
/// `.env` are treated as extension-less.
fn split_extension(name: &str) -> Option<(&str, &str)> {
    let (stem, ext) = name.rsplit_once('.')?;
    if stem.is_empty()
        || ext.is_empty()
        || ext.len() > 10
        || !ext.chars().all(|c| c.is_ascii_alphanumeric())
        || !ext.chars().any(|c| c.is_ascii_alphabetic())
    {
        return None;
    }
    Some((stem, ext))
}

/// Guarantee the download name carries an extension derived from the MIME type.
/// Object storage and signed download links often expose opaque names with no
/// suffix (e.g. `Content-Disposition: filename="W0fepAJy..."`), which would be
/// saved as extension-less files that cannot be opened locally. Existing
/// plausible extensions are kept as-is so legacy exports (e.g. CSV served as
/// `application/vnd.ms-excel`) are not renamed against the server's intent.
fn ensure_extension(name: &str, mime: &str) -> String {
    let trimmed = name.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() {
        return format!("download.{}", extension_for_mime(mime));
    }
    if split_extension(trimmed).is_some() {
        return trimmed.to_string();
    }
    format!("{}.{}", trimmed, extension_for_mime(mime))
}

fn file_name_from_url(url: &str) -> Option<String> {
    let parsed = Url::parse(url).ok()?;
    let last = parsed.path_segments()?.filter(|s| !s.is_empty()).last()?;
    let clean = sanitize_file_name(&percent_decode(last));
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

/// Pick a sensible download name: Content-Disposition first, then the URL path,
/// then a generic `download.<ext>` derived from the MIME type. Every branch is
/// passed through `ensure_extension` so the saved file always has a suffix.
fn detect_file_name(headers: &HashMap<String, String>, url: &str, mime: &str) -> String {
    if let Some(name) = header_value(headers, "content-disposition")
        .and_then(parse_content_disposition_filename)
        .map(|name| sanitize_file_name(&name))
        .filter(|name| !name.is_empty())
    {
        return ensure_extension(&name, mime);
    }
    match file_name_from_url(url) {
        Some(name) => ensure_extension(&name, mime),
        None => format!("download.{}", extension_for_mime(mime)),
    }
}

async fn execute(config: &RequestConfig) -> Result<ResponseData, String> {
    if config.url.trim().is_empty() {
        return Err("请输入请求 URL".into());
    }
    let client = build_client()?;
    execute_with_client(&client, config).await
}

async fn execute_with_client(
    client: &reqwest::Client,
    config: &RequestConfig,
) -> Result<ResponseData, String> {
    let request = build_request(client, config)?;
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            format!("请求超时（{} 秒）", REQUEST_TIMEOUT.as_secs())
        } else {
            e.to_string()
        }
    })?;

    let status = response.status();
    let status_text = status.canonical_reason().unwrap_or("").to_string();
    let final_url = response.url().to_string();
    let mut resp_headers: HashMap<String, String> = HashMap::new();
    for (key, value) in response.headers() {
        resp_headers.insert(
            key.as_str().to_string(),
            value.to_str().unwrap_or("").to_string(),
        );
    }

    // Stream with a hard cap so an unbounded body cannot freeze the webview.
    let mut buf: Vec<u8> = Vec::new();
    let mut truncated = false;
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                let remaining = MAX_BODY_BYTES.saturating_sub(buf.len());
                if chunk.len() > remaining {
                    buf.extend_from_slice(&chunk[..remaining]);
                    truncated = true;
                    break;
                }
                buf.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(e) => return Err(e.to_string()),
        }
    }

    let size = buf.len();
    let mime_type = content_type_of(&resp_headers);
    // Missing or generic Content-Type falls back to a UTF-8 / NUL-byte probe so
    // servers that mislabel text as octet-stream keep the old text view.
    let is_binary = !buf.is_empty()
        && if mime_type.is_empty() || mime_type == "application/octet-stream" {
            !looks_like_text(&buf)
        } else {
            !is_textual_mime(&mime_type)
        };

    let (body, binary_base64, text_preview, file_name) = if is_binary {
        (
            String::new(),
            BASE64.encode(&buf),
            String::from_utf8_lossy(&buf[..buf.len().min(MAX_BINARY_PREVIEW_BYTES)]).into_owned(),
            detect_file_name(&resp_headers, &final_url, &mime_type),
        )
    } else {
        (
            String::from_utf8_lossy(&buf).into_owned(),
            String::new(),
            String::new(),
            String::new(),
        )
    };

    Ok(ResponseData {
        ok: status.is_success(),
        status: status.as_u16(),
        status_text,
        headers: resp_headers,
        body,
        duration_ms: 0,
        size,
        truncated,
        final_url: Some(final_url),
        error: None,
        is_binary,
        mime_type,
        file_name,
        binary_base64,
        text_preview,
    })
}

/// Save a binary response payload through the native save dialog. Returns
/// `None` when the user cancels the dialog.
#[tauri::command]
pub async fn save_response_file(
    app: AppHandle,
    binary_base64: String,
    file_name: String,
    mime_type: String,
) -> Result<Option<SavedFile>, String> {
    let bytes = BASE64
        .decode(binary_base64.as_bytes())
        .map_err(|e| format!("附件数据解码失败：{}", e))?;
    if bytes.is_empty() {
        return Err("没有可保存的内容".into());
    }
    if bytes.len() > MAX_BODY_BYTES {
        return Err(format!(
            "附件大小超过上限（{} MB）",
            MAX_BODY_BYTES / (1024 * 1024)
        ));
    }
    let suggested = sanitize_file_name(&file_name);
    let default_name = if suggested.is_empty() {
        format!("download.{}", extension_for_mime(&mime_type))
    } else {
        ensure_extension(&suggested, &mime_type)
    };

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(default_name)
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx.await.map_err(|_| "保存对话框已关闭".to_string())?;
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let target: PathBuf = file_path
        .into_path()
        .map_err(|e| format!("无法写入所选路径：{}", e))?;
    fs::write(&target, &bytes).map_err(|e| format!("写入文件失败：{}", e))?;
    Ok(Some(SavedFile {
        path: target.display().to_string(),
        bytes: bytes.len(),
    }))
}

pub(crate) fn record_history(app: &AppHandle, mut entry: HistoryEntry, result: &ResponseData) {
    entry.status = result.status;
    entry.duration_ms = result.duration_ms;
    entry.error = result.error.clone();
    let mut list: Vec<HistoryEntry> = read_json(app, "history.json");
    list.insert(0, entry);
    list.truncate(HISTORY_LIMIT);
    let _ = write_json(app, "history.json", &list);
}

#[tauri::command]
pub async fn send_request(app: AppHandle, config: RequestConfig) -> ResponseData {
    let started = Instant::now();
    let entry = HistoryEntry {
        id: uid(),
        at: now_iso(),
        status: 0,
        duration_ms: 0,
        error: None,
        config: sanitize_config(&config),
    };

    let result = match execute(&config).await {
        Ok(mut data) => {
            data.duration_ms = started.elapsed().as_millis() as u64;
            data
        }
        Err(message) => ResponseData {
            ok: false,
            status: 0,
            status_text: "Request Error".into(),
            duration_ms: started.elapsed().as_millis() as u64,
            error: Some(message),
            ..Default::default()
        },
    };

    record_history(&app, entry, &result);
    result
}

#[tauri::command]
pub fn list_history(app: AppHandle) -> Vec<HistoryEntry> {
    read_json(&app, "history.json")
}

#[tauri::command]
pub fn clear_history(app: AppHandle) -> Result<bool, String> {
    write_json(&app, "history.json", &[] as &[HistoryEntry]).map(|_| true)
}

#[tauri::command]
pub fn list_collections(app: AppHandle) -> Vec<Collection> {
    read_json(&app, "collections.json")
}

#[tauri::command]
pub fn save_collections(app: AppHandle, collections: Vec<Collection>) -> Result<bool, String> {
    let safe: Vec<Collection> = collections
        .into_iter()
        .map(|mut group| {
            for req in &mut group.requests {
                req.config = sanitize_config(&req.config);
            }
            group
        })
        .collect();
    write_json(&app, "collections.json", &safe).map(|_| true)
}

#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

struct Sample {
    status: u16,
    size: usize,
    duration_ms: u64,
    error: Option<String>,
}

/// Lightweight request for load testing: sends the request, drains the body up
/// to the same 5 MB safety cap, but neither stores nor returns the body text.
async fn execute_sample(client: &reqwest::Client, config: &RequestConfig) -> Result<(u16, usize), String> {
    if config.url.trim().is_empty() {
        return Err("请输入请求 URL".into());
    }
    let request = build_request(client, config)?;
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            format!("请求超时（{} 秒）", REQUEST_TIMEOUT.as_secs())
        } else {
            e.to_string()
        }
    })?;
    let status = response.status().as_u16();
    let mut size = 0usize;
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                size += chunk.len();
                if size >= MAX_BODY_BYTES {
                    size = MAX_BODY_BYTES;
                    break;
                }
            }
            Ok(None) => break,
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok((status, size))
}

fn percentile(sorted: &[u64], p: usize) -> u64 {
    if sorted.is_empty() {
        return 0;
    }
    let idx = (sorted.len() * p).div_ceil(100).saturating_sub(1);
    sorted[idx.min(sorted.len() - 1)]
}

fn latency_stats(samples: &[Sample]) -> LatencyStats {
    let mut values: Vec<u64> = samples.iter().map(|s| s.duration_ms).collect();
    values.sort_unstable();
    let sum: u128 = values.iter().map(|&v| v as u128).sum();
    LatencyStats {
        min_ms: values.first().copied().unwrap_or(0),
        avg_ms: if values.is_empty() {
            0.0
        } else {
            sum as f64 / values.len() as f64
        },
        p50_ms: percentile(&values, 50),
        p95_ms: percentile(&values, 95),
        p99_ms: percentile(&values, 99),
        max_ms: values.last().copied().unwrap_or(0),
    }
}

fn target_report(target: &LoadTestTarget, samples: &[Sample], elapsed_ms: u64) -> LoadTestTargetReport {
    let total = samples.len();
    let mut success = 0usize;
    let mut status_counts: HashMap<String, usize> = HashMap::new();
    let mut errors: Vec<String> = Vec::new();
    let mut size_sum = 0usize;

    for s in samples {
        size_sum += s.size;
        let key = if s.status > 0 {
            s.status.to_string()
        } else {
            "ERR".into()
        };
        *status_counts.entry(key).or_insert(0) += 1;
        if (200..300).contains(&s.status) {
            success += 1;
        } else {
            let message = s.error.clone().unwrap_or_else(|| format!("HTTP {}", s.status));
            if !errors.contains(&message) && errors.len() < 5 {
                errors.push(message);
            }
        }
    }

    let failed = total - success;
    let secs = (elapsed_ms as f64 / 1000.0).max(0.001);
    LoadTestTargetReport {
        id: target.id.clone(),
        name: target.name.clone(),
        method: target.config.method.clone(),
        url: target.config.url.clone(),
        total,
        success,
        failed,
        error_rate: if total == 0 { 0.0 } else { failed as f64 * 100.0 / total as f64 },
        qps: total as f64 / secs,
        avg_size: if total == 0 { 0.0 } else { size_sum as f64 / total as f64 },
        latency: latency_stats(samples),
        status_counts,
        errors,
    }
}

#[tauri::command]
pub fn cancel_load_test(control: State<'_, LoadTestControl>) {
    control.running.store(false, Ordering::SeqCst);
}

#[tauri::command]
pub async fn run_load_test(
    control: State<'_, LoadTestControl>,
    config: LoadTestConfig,
) -> Result<LoadTestReport, String> {
    execute_load_test(Arc::clone(&control.running), config).await
}

async fn execute_load_test(
    flag: Arc<AtomicBool>,
    config: LoadTestConfig,
) -> Result<LoadTestReport, String> {
    if config.targets.is_empty() {
        return Err("请至少添加一个压测 API".into());
    }
    if config.targets.len() > MAX_LOAD_TARGETS {
        return Err(format!("单次最多压测 {} 个 API", MAX_LOAD_TARGETS));
    }
    let concurrency = config.concurrency.clamp(1, MAX_LOAD_CONCURRENCY);
    let iterations = config.iterations_per_target.clamp(1, MAX_LOAD_ITERATIONS);
    for target in &config.targets {
        if target.config.url.trim().is_empty() {
            return Err(format!("API「{}」缺少 URL", target.name));
        }
    }

    let started = Instant::now();
    let started_at = now_iso();
    flag.store(true, Ordering::SeqCst);

    let client = build_client()?;
    let sem = Arc::new(Semaphore::new(concurrency));
    let mut set = tokio::task::JoinSet::new();

    let jobs = config.targets.len() * iterations;
    for job in 0..jobs {
        let target_idx = job / iterations;
        let target = config.targets[target_idx].clone();
        let sem = Arc::clone(&sem);
        let flag = Arc::clone(&flag);
        let client = client.clone();
        set.spawn(async move {
            let _permit = sem.acquire_owned().await.expect("semaphore closed");
            let t0 = Instant::now();
            let outcome = if flag.load(Ordering::SeqCst) {
                execute_sample(&client, &target.config).await
            } else {
                Err("已取消".into())
            };
            let duration_ms = t0.elapsed().as_millis() as u64;
            (target_idx, outcome, duration_ms)
        });
    }

    let mut samples: Vec<Vec<Sample>> = (0..config.targets.len()).map(|_| Vec::new()).collect();
    while let Some(joined) = set.join_next().await {
        if let Ok((idx, outcome, duration_ms)) = joined {
            // Cancelled jobs are excluded so they are not counted as server failures.
            if matches!(&outcome, Err(e) if e == "已取消") {
                continue;
            }
            let (status, size, error) = match outcome {
                Ok((status, size)) => (status, size, None),
                Err(e) => (0, 0, Some(e)),
            };
            samples[idx].push(Sample { status, size, duration_ms, error });
        }
    }

    let cancelled = !flag.load(Ordering::SeqCst);
    flag.store(false, Ordering::SeqCst);
    let elapsed_ms = started.elapsed().as_millis() as u64;
    let secs = (elapsed_ms as f64 / 1000.0).max(0.001);

    let reports: Vec<LoadTestTargetReport> = config
        .targets
        .iter()
        .zip(samples.iter())
        .map(|(t, s)| target_report(t, s, elapsed_ms))
        .collect();
    let all: Vec<Sample> = samples.into_iter().flatten().collect();
    let total = all.len();
    let total_success = all.iter().filter(|s| (200..300).contains(&s.status)).count();
    let total_failed = total - total_success;

    Ok(LoadTestReport {
        started_at,
        finished_at: now_iso(),
        elapsed_ms,
        concurrency,
        iterations_per_target: iterations,
        total_requests: total,
        total_success,
        total_failed,
        error_rate: if total == 0 { 0.0 } else { total_failed as f64 * 100.0 / total as f64 },
        qps: total as f64 / secs,
        latency: latency_stats(&all),
        cancelled,
        targets: reports,
    })
}

// ---- OpenAI-compatible AI report analysis -------------------------------

#[tauri::command]
pub fn get_ai_config(app: AppHandle) -> AiConfig {
    read_json_object::<AiConfig>(&app, "ai-config.json").normalized()
}

#[tauri::command]
pub fn save_ai_config(app: AppHandle, config: AiConfig) -> Result<bool, String> {
    let normalized = config.normalized();
    normalized.endpoint()?;
    write_json_object(&app, "ai-config.json", &normalized).map(|_| true)
}

#[tauri::command]
pub async fn test_ai_config(config: AiConfig) -> Result<String, String> {
    let config = config.normalized();
    let reply = call_chat_completion(
        &config,
        vec![json!({ "role": "user", "content": "请只回复 OK" })],
        16,
    )
    .await?;
    Ok(reply.trim().to_string())
}

#[tauri::command]
pub async fn generate_ai_report(
    config: AiConfig,
    report: LoadTestReport,
) -> Result<String, String> {
    let config = config.normalized();
    let system = "你是资深性能测试与后端架构分析师。用户会提供一份 HTTP 接口压测报告，请仅依据其中给出的真实数据，用简体中文 Markdown 输出分析报告，结构固定为：\n\
        ## 结论摘要\n\
        ## 关键指标解读\n\
        ## 分接口分析\n\
        ## 风险与瓶颈定位\n\
        ## 优化建议\n\
        ## 后续压测建议\n\
        不要编造未提供的数值，不要输出前言或代码块包裹。";
    let user = format!(
        "以下为 Pulse API Studio 压测报告数据，请据此生成分析：\n\n{}",
        build_ai_prompt(&report)
    );
    call_chat_completion(
        &config,
        vec![
            json!({ "role": "system", "content": system }),
            json!({ "role": "user", "content": user }),
        ],
        config.max_tokens,
    )
    .await
}

/// Deterministic, bounded prompt serialization from a load test report.
fn build_ai_prompt(report: &LoadTestReport) -> String {
    const MAX_TARGETS: usize = 20;
    const MAX_ERRORS: usize = 5;
    const MAX_URL_LEN: usize = 180;
    let l = &report.latency;
    let mut lines = vec![
        "- 测试时间：".to_string() + &report.started_at + " ~ " + &report.finished_at,
        format!("- 运行时长：{} ms；是否手动取消：{}", report.elapsed_ms, report.cancelled),
        format!("- 并发数：{}；每接口请求数：{}", report.concurrency, report.iterations_per_target),
        format!("- 总请求数：{}；成功：{}；失败：{}；错误率：{:.2}%", report.total_requests, report.total_success, report.total_failed, report.error_rate),
        format!("- 吞吐量：{:.2} req/s", report.qps),
        format!(
            "- 总体延迟(ms)：最小 {} / 平均 {:.2} / P50 {} / P95 {} / P99 {} / 最大 {}",
            l.min_ms, l.avg_ms, l.p50_ms, l.p95_ms, l.p99_ms, l.max_ms
        ),
        String::new(),
        "## 各接口明细".into(),
    ];
    for t in report.targets.iter().take(MAX_TARGETS) {
        let tl = &t.latency;
        let url = if t.url.len() > MAX_URL_LEN {
            format!("{}…", &t.url[..MAX_URL_LEN])
        } else {
            t.url.clone()
        };
        let statuses: Vec<String> = {
            let mut items: Vec<_> = t.status_counts.iter().collect();
            items.sort_by(|a, b| a.0.cmp(b.0));
            items.iter().map(|(k, v)| format!("{}×{}", k, v)).collect()
        };
        lines.push(format!(
            "- {} [{} {}]：总数 {} / 成功 {} / 失败 {} / 错误率 {:.2}% / QPS {:.2} / 平均响应 {:.0} B",
            t.name, t.method, url, t.total, t.success, t.failed, t.error_rate, t.qps, t.avg_size
        ));
        lines.push(format!(
            "  - 延迟(ms)：最小 {} / 平均 {:.2} / P50 {} / P95 {} / P99 {} / 最大 {}；状态码：{}",
            tl.min_ms, tl.avg_ms, tl.p50_ms, tl.p95_ms, tl.p99_ms, tl.max_ms,
            if statuses.is_empty() { "无".into() } else { statuses.join(", ") }
        ));
        if !t.errors.is_empty() {
            let samples: Vec<&str> = t.errors.iter().take(MAX_ERRORS).map(|s| s.as_str()).collect();
            lines.push(format!("  - 错误样本：{}", samples.join(" | ")));
        }
    }
    lines.join("\n")
}

/// Extract the assistant text from an OpenAI-compatible chat completion JSON.
fn parse_chat_content(body: &str) -> Result<String, String> {
    let value: Value = serde_json::from_str(body)
        .map_err(|e| format!("模型响应不是有效 JSON：{}", e))?;
    if let Some(message) = value.get("error").and_then(|e| {
        e.as_str()
            .or_else(|| e.get("message").and_then(|m| m.as_str()))
    }) {
        return Err(format!("模型服务返回错误：{}", truncate(message, 400)));
    }
    let content = value
        .pointer("/choices/0/message/content")
        .ok_or_else(|| "模型响应缺少 choices[0].message.content".to_string())?;
    let text = match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
            .collect::<Vec<_>>()
            .join(""),
        _ => return Err("模型响应内容格式不受支持".into()),
    };
    if text.trim().is_empty() {
        return Err("模型返回了空内容".into());
    }
    Ok(text)
}

fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        text.to_string()
    } else {
        text.chars().take(limit).collect::<String>() + "…"
    }
}

async fn call_chat_completion(
    config: &AiConfig,
    messages: Vec<Value>,
    max_tokens: u32,
) -> Result<String, String> {
    let endpoint = config.endpoint()?;
    let client = reqwest::Client::builder()
        .timeout(AI_TIMEOUT)
        .redirect(Policy::limited(5))
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = client.post(&endpoint).json(&json!({
        "model": config.model.trim(),
        "temperature": config.temperature,
        "max_tokens": max_tokens,
        "messages": messages,
    }));
    if !config.api_key.trim().is_empty() {
        request = request.bearer_auth(config.api_key.trim());
    }
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            format!("模型请求超时（{} 秒）", AI_TIMEOUT.as_secs())
        } else {
            format!("无法连接 OpenAPI 服务：{}", e)
        }
    })?;
    let status = response.status();
    // Cap error/response body so a misbehaving service cannot blow up memory.
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    let body = String::from_utf8_lossy(&bytes[..bytes.len().min(2 * 1024 * 1024)]);
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| {
                v.get("error")
                    .and_then(|e| e.get("message").or_else(|| e.as_object().map(|_| e)))
                    .and_then(|m| m.as_str().map(|s| s.to_string()))
                    .or_else(|| v.get("message").and_then(|m| m.as_str().map(|s| s.to_string())))
            })
            .unwrap_or_else(|| truncate(body.trim(), 300));
        return Err(format!("HTTP {}：{}", status.as_u16(), truncate(&detail, 400)));
    }
    parse_chat_content(&body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    fn serve_once(
        response_body: String,
        content_type: &str,
    ) -> (u16, Arc<Mutex<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let captured = Arc::new(Mutex::new(String::new()));
        let sink = Arc::clone(&captured);
        let ct = content_type.to_string();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 65536];
            let mut req: Vec<u8> = Vec::new();
            loop {
                let Ok(n) = stream.read(&mut buf) else { break };
                if n == 0 { break; }
                req.extend_from_slice(&buf[..n]);
                if let Some(pos) = req.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&req[..pos]);
                    let len = head
                        .lines()
                        .find(|l| l.to_ascii_lowercase().starts_with("content-length:"))
                        .and_then(|l| l.split(':').nth(1))
                        .and_then(|v| v.trim().parse::<usize>().ok())
                        .unwrap_or(0);
                    let start = pos + 4;
                    while req.len() - start < len {
                        let Ok(n) = stream.read(&mut buf) else { break };
                        if n == 0 { break; }
                        req.extend_from_slice(&buf[..n]);
                    }
                    *sink.lock().unwrap() = String::from_utf8_lossy(&req).into_owned();
                    break;
                }
            }
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                ct,
                response_body.len()
            );
            let _ = stream.write_all(header.as_bytes());
            let _ = stream.write_all(response_body.as_bytes());
        });
        (port, captured)
    }

    fn cfg(method: &str, port: u16, path: &str) -> RequestConfig {
        RequestConfig {
            method: method.into(),
            url: format!("http://127.0.0.1:{}{}", port, path),
            ..Default::default()
        }
    }

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Runtime::new().unwrap()
    }

    #[test]
    fn params_and_api_key_header() {
        let (port, seen) = serve_once(r#"{"ok":true}"#.into(), "application/json");
        let mut c = cfg("GET", port, "/echo");
        c.params.push(crate::models::KeyValueRow {
            key: "q".into(),
            value: "hello".into(),
            enabled: true,
            ..Default::default()
        });
        c.auth = AuthConfig {
            auth_type: "apikey".into(),
            api_key_name: "X-API-Key".into(),
            api_key_value: "secret".into(),
            api_key_in: "header".into(),
            ..Default::default()
        };
        let r = rt().block_on(execute(&c)).unwrap();
        assert_eq!(r.status, 200);
        assert_eq!(r.body, r#"{"ok":true}"#);
        let req = seen.lock().unwrap().clone();
        assert!(req.contains("/echo?q=hello"), "query missing: {}", req);
        assert!(req.to_ascii_lowercase().contains("x-api-key: secret"));
    }

    #[test]
    fn basic_and_bearer_auth() {
        let (port, seen) = serve_once("ok".into(), "text/plain");
        let mut c = cfg("GET", port, "/");
        c.auth = AuthConfig {
            auth_type: "basic".into(),
            username: "admin".into(),
            password: "1234".into(),
            ..Default::default()
        };
        rt().block_on(execute(&c)).unwrap();
        let expected = format!("Basic {}", BASE64.encode("admin:1234"));
        assert!(seen.lock().unwrap().contains(&expected));

        let (port2, seen2) = serve_once("ok".into(), "text/plain");
        let mut c2 = cfg("GET", port2, "/");
        c2.auth = AuthConfig {
            auth_type: "bearer".into(),
            token: "tok-abc".into(),
            ..Default::default()
        };
        rt().block_on(execute(&c2)).unwrap();
        assert!(seen2
            .lock()
            .unwrap()
            .to_ascii_lowercase()
            .contains("authorization: bearer tok-abc"));
    }

    #[test]
    fn api_key_in_query_and_post_body() {
        let (port, seen) = serve_once("created".into(), "text/plain");
        let mut c = cfg("POST", port, "/save");
        c.body_mode = "json".into();
        c.body = r#"{"ping":true}"#.into();
        c.auth = AuthConfig {
            auth_type: "apikey".into(),
            api_key_name: "key".into(),
            api_key_value: "k1".into(),
            api_key_in: "query".into(),
            ..Default::default()
        };
        let r = rt().block_on(execute(&c)).unwrap();
        assert_eq!(r.body, "created");
        let req = seen.lock().unwrap().clone();
        assert!(req.contains("/save?key=k1"));
        assert!(req.to_ascii_lowercase().contains("content-type: application/json"));
        assert!(req.contains(r#"{"ping":true}"#));
    }

    #[test]
    fn caps_oversized_response_at_5mb() {
        let big = "x".repeat(8 * 1024 * 1024);
        let (port, _) = serve_once(big, "text/plain");
        let c = cfg("GET", port, "/big");
        let r = rt().block_on(execute(&c)).unwrap();
        assert_eq!(r.status, 200);
        assert!(r.truncated, "expected truncated flag");
        assert!(r.size <= MAX_BODY_BYTES, "size {} exceeded cap", r.size);
        assert_eq!(r.body.len(), r.size);
    }

    fn serve_many(connections: usize) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for _ in 0..connections {
                let Ok((mut stream, _)) = listener.accept() else { break };
                std::thread::spawn(move || {
                    let mut buf = [0u8; 4096];
                    let _ = stream.read(&mut buf);
                    let body = b"ok";
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(head.as_bytes());
                    let _ = stream.write_all(body);
                });
            }
        });
        port
    }

    #[test]
    fn load_test_multiple_targets_concurrently() {
        let iterations = 6;
        let p1 = serve_many(iterations);
        let p2 = serve_many(iterations);
        let control = LoadTestControl::default();
        let config = LoadTestConfig {
            concurrency: 4,
            iterations_per_target: iterations,
            targets: vec![
                LoadTestTarget {
                    id: "a".into(),
                    name: "API A".into(),
                    config: cfg("GET", p1, "/a"),
                },
                LoadTestTarget {
                    id: "b".into(),
                    name: "API B".into(),
                    config: cfg("GET", p2, "/b"),
                },
            ],
        };
        let report = rt()
            .block_on(execute_load_test(Arc::clone(&control.running), config))
            .unwrap();
        assert_eq!(report.total_requests, 12);
        assert_eq!(report.total_success, 12);
        assert_eq!(report.total_failed, 0);
        assert_eq!(report.targets.len(), 2);
        assert_eq!(report.targets[0].total, iterations);
        assert_eq!(report.targets[1].total, iterations);
        assert_eq!(report.targets[0].status_counts.get("200"), Some(&iterations));
        assert!(report.latency.p95_ms >= report.latency.p50_ms);
        assert!(!report.cancelled);
    }

    #[test]
    fn latency_percentiles() {
        let samples: Vec<Sample> = (1..=100)
            .map(|v| Sample { status: 200, size: 2, duration_ms: v, error: None })
            .collect();
        let stats = latency_stats(&samples);
        assert_eq!(stats.min_ms, 1);
        assert_eq!(stats.max_ms, 100);
        assert_eq!(stats.p50_ms, 50);
        assert_eq!(stats.p95_ms, 95);
        assert_eq!(stats.p99_ms, 99);
        assert!((stats.avg_ms - 50.5).abs() < 0.01);
    }

    #[test]
    fn parse_chat_content_variants() {
        let plain = r###"{"choices":[{"message":{"content":"## 结论摘要\n正常"}}]}"###;
        assert_eq!(parse_chat_content(plain).unwrap(), "## 结论摘要\n正常");

        let parts = r#"{"choices":[{"message":{"content":[{"type":"text","text":"A"},{"type":"text","text":"B"}]}}]}"#;
        assert_eq!(parse_chat_content(parts).unwrap(), "AB");

        let err = r#"{"error":{"message":"invalid api key"}}"#;
        assert!(parse_chat_content(err).unwrap_err().contains("invalid api key"));
        assert!(parse_chat_content(r#"{"choices":[]}"#).is_err());
        assert!(parse_chat_content(r#"{"choices":[{"message":{"content":"  "}}]}"#).is_err());
    }

    #[test]
    fn ai_endpoint_and_prompt() {
        let mut c = AiConfig::default();
        assert_eq!(c.endpoint().unwrap(), "https://api.openai.com/v1/chat/completions");
        c.base_url = "http://127.0.0.1:11434/v1/".into();
        assert_eq!(c.endpoint().unwrap(), "http://127.0.0.1:11434/v1/chat/completions");
        c.base_url = "http://127.0.0.1:8000/v1/chat/completions".into();
        assert_eq!(c.endpoint().unwrap(), "http://127.0.0.1:8000/v1/chat/completions");

        let report = LoadTestReport {
            total_requests: 10,
            total_success: 9,
            total_failed: 1,
            error_rate: 10.0,
            qps: 20.0,
            targets: vec![LoadTestTargetReport {
                name: "用户列表".into(),
                method: "GET".into(),
                url: "http://127.0.0.1:9001/users".into(),
                total: 10,
                success: 9,
                failed: 1,
                error_rate: 10.0,
                qps: 20.0,
                latency: LatencyStats { p95_ms: 85, ..Default::default() },
                status_counts: HashMap::from([("200".into(), 9), ("500".into(), 1)]),
                errors: vec!["HTTP 500".into()],
                ..Default::default()
            }],
            ..Default::default()
        };
        let prompt = build_ai_prompt(&report);
        assert!(prompt.contains("总请求数：10"));
        assert!(prompt.contains("用户列表"));
        assert!(prompt.contains("P95"));
        assert!(prompt.contains("500×1"));
        assert!(prompt.contains("HTTP 500"));
    }

    #[test]
    fn generate_ai_report_against_openai_compatible_endpoint() {
        let reply = "## 结论摘要\n整体可用，存在少量 500 错误。";
        let response = serde_json::json!({
            "id": "chatcmpl-test",
            "object": "chat.completion",
            "choices": [{ "index": 0, "message": { "role": "assistant", "content": reply } }]
        })
        .to_string();
        let (port, seen) = serve_once(response, "application/json");
        let config = AiConfig {
            base_url: format!("http://127.0.0.1:{}/v1", port),
            api_key: "sk-local-test".into(),
            model: "local-model".into(),
            ..Default::default()
        };
        let report = LoadTestReport {
            total_requests: 4,
            total_success: 4,
            qps: 12.0,
            ..Default::default()
        };
        let content = rt().block_on(generate_ai_report(config, report)).unwrap();
        assert_eq!(content, reply);
        let req = seen.lock().unwrap().clone();
        assert!(req.to_ascii_lowercase().contains("authorization: bearer sk-local-test"));
        assert!(req.contains("local-model"));
        assert!(req.contains("/v1/chat/completions"));
        assert!(req.contains("## 结论摘要"));
    }

    fn serve_raw_once(response_body: &str) -> (u16, Arc<Mutex<Vec<u8>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let captured = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&captured);
        let body = response_body.to_string();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 65536];
            let mut req: Vec<u8> = Vec::new();
            loop {
                let Ok(n) = stream.read(&mut buf) else { break };
                if n == 0 { break; }
                req.extend_from_slice(&buf[..n]);
                if let Some(pos) = req.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&req[..pos]);
                    let len = head
                        .lines()
                        .find(|l| l.to_ascii_lowercase().starts_with("content-length:"))
                        .and_then(|l| l.split(':').nth(1))
                        .and_then(|v| v.trim().parse::<usize>().ok())
                        .unwrap_or(0);
                    let start = pos + 4;
                    while req.len() - start < len {
                        let Ok(n) = stream.read(&mut buf) else { break };
                        if n == 0 { break; }
                        req.extend_from_slice(&buf[..n]);
                    }
                    *sink.lock().unwrap() = req[..start + len].to_vec();
                    break;
                }
            }
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(header.as_bytes());
            let _ = stream.write_all(body.as_bytes());
        });
        (port, captured)
    }

    #[test]
    fn multipart_form_data_uploads_text_and_binary_file() {
        let raw_file: Vec<u8> = vec![0x00, 0x01, 0x02, 0xFE, 0xFF, b'P', b'N', b'G'];
        let (port, seen) = serve_raw_once("uploaded");
        let mut c = cfg("POST", port, "/upload");
        c.body_mode = "form-data".into();
        c.params.push(crate::models::KeyValueRow {
            key: "token".into(), value: "p1".into(), enabled: true, ..Default::default()
        });
        c.auth = AuthConfig {
            auth_type: "bearer".into(), token: "tok-123".into(), ..Default::default()
        };
        // A stale Content-Type header must be ignored so reqwest emits its boundary.
        c.headers.push(crate::models::KeyValueRow {
            key: "Content-Type".into(), value: "application/json".into(),
            enabled: true, ..Default::default()
        });
        c.form_data = vec![
            MultipartField {
                id: "1".into(), key: "title".into(), field_type: "text".into(),
                value: "测试报告".into(), enabled: true, ..Default::default()
            },
            MultipartField {
                id: "2".into(), key: "file".into(), field_type: "file".into(),
                file_name: "attachment.bin".into(), file_mime: "application/octet-stream".into(),
                file_size: raw_file.len(), file_base64: BASE64.encode(&raw_file),
                enabled: true, ..Default::default()
            },
            MultipartField {
                id: "3".into(), key: "ignored".into(), field_type: "text".into(),
                value: "no".into(), enabled: false, ..Default::default()
            },
        ];
        let r = rt().block_on(execute(&c)).unwrap();
        assert_eq!(r.body, "uploaded");
        let req = seen.lock().unwrap().clone();
        let text = String::from_utf8_lossy(&req);
        assert!(text.to_ascii_lowercase().contains("content-type: multipart/form-data; boundary="));
        assert!(!text.to_ascii_lowercase().contains("content-type: application/json"));
        assert!(text.contains("/upload?token=p1"));
        assert!(text.to_ascii_lowercase().contains("authorization: bearer tok-123"));
        assert!(text.contains("name=\"title\""));
        assert!(text.contains("测试报告"));
        assert!(text.contains("name=\"file\"; filename=\"attachment.bin\""));
        assert!(text.to_ascii_lowercase().contains("content-type: application/octet-stream"));
        assert!(!text.contains("name=\"ignored\""));
        assert!(req.windows(raw_file.len()).any(|w| w == raw_file.as_slice()), "binary payload missing");
    }

    #[test]
    fn sanitize_config_strips_attachment_bytes() {
        let c = RequestConfig {
            form_data: vec![MultipartField {
                id: "1".into(), key: "file".into(), field_type: "file".into(),
                file_name: "a.txt".into(), file_mime: "text/plain".into(),
                file_size: 12, file_base64: BASE64.encode(b"hello world!"),
                enabled: true, ..Default::default()
            }],
            ..Default::default()
        };
        let safe = sanitize_config(&c);
        assert_eq!(safe.form_data[0].file_base64, "");
        assert_eq!(safe.form_data[0].file_name, "a.txt");
        assert_eq!(safe.form_data[0].file_mime, "text/plain");
        assert_eq!(safe.form_data[0].file_size, 12);
        assert_eq!(c.form_data[0].file_base64, BASE64.encode(b"hello world!"));
    }

    #[test]
    fn reject_oversized_multipart_file() {
        let oversized = vec![b'x'; MAX_UPLOAD_FILE_BYTES + 1];
        let form = build_multipart_form(&[MultipartField {
            id: "1".into(), key: "file".into(), field_type: "file".into(),
            file_name: "big.bin".into(), file_mime: "application/octet-stream".into(),
            file_base64: BASE64.encode(&oversized), enabled: true, ..Default::default()
        }]);
        let err = form.unwrap_err();
        assert!(err.contains("超过单文件"), "unexpected error: {}", err);
    }

    fn serve_binary_once(body: Vec<u8>, extra_headers: &str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let extra = extra_headers.to_string();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let head = format!(
                "HTTP/1.1 200 OK\r\n{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                extra,
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
        });
        port
    }

    #[test]
    fn attachment_helpers() {
        assert!(is_textual_mime("text/csv"));
        assert!(is_textual_mime("application/problem+json"));
        assert!(is_textual_mime("image/svg+xml"));
        assert!(!is_textual_mime("image/png"));
        assert!(!is_textual_mime("application/pdf"));
        assert!(!is_textual_mime("application/octet-stream"));
        assert!(looks_like_text("你好".as_bytes()));
        assert!(!looks_like_text(&[0x89, 0x50, 0x4E, 0x47]));
        assert!(!looks_like_text(&[b'a', 0, b'b']));
        assert_eq!(percent_decode("a%20b%E4%BD%A0"), "a b你");
        assert_eq!(
            parse_content_disposition_filename("attachment; filename=\"a.txt\"").as_deref(),
            Some("a.txt")
        );
        assert_eq!(
            parse_content_disposition_filename(
                "attachment; filename*=UTF-8''%E6%8A%A5%E5%91%8A.pdf"
            )
            .as_deref(),
            Some("报告.pdf")
        );
        assert_eq!(sanitize_file_name("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_file_name("a/b\\c:d?.png"), "cd.png");
        assert_eq!(sanitize_file_name(".."), "");
        assert_eq!(
            detect_file_name(
                &HashMap::from([("Content-Type".into(), "image/png".into())]),
                "https://x.test/api/download/42",
                "image/png"
            ),
            "42.png"
        );
        assert_eq!(
            detect_file_name(&HashMap::new(), "https://x.test/", "application/pdf"),
            "download.pdf"
        );

        // Extension-less names must inherit the MIME suffix (signed links, opaque tokens).
        let token = "W0fepAJy3Nv-Gi7sdoHR0vnf_zsjtuPMcFP8seYX2VxUv3v2hbr4o6BoigN1mhcQrUlfq_LK0M";
        assert_eq!(
            detect_file_name(
                &HashMap::from([(
                    "content-disposition".into(),
                    format!("attachment; filename=\"{}\"", token),
                )]),
                "https://oss.test/files/other-name",
                "application/pdf"
            ),
            format!("{}.pdf", token)
        );
        assert_eq!(
            detect_file_name(&HashMap::new(), "https://oss.test/bucket/opaqueToken", "application/pdf"),
            "opaqueToken.pdf"
        );
        assert_eq!(
            detect_file_name(
                &HashMap::from([(
                    "content-disposition".into(),
                    "attachment; filename*=UTF-8''%E6%8A%A5%E5%91%8A".into(),
                )]),
                "https://x.test/download",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            ),
            "报告.xlsx"
        );
        // A dot inside a version or token is not an extension.
        assert_eq!(
            detect_file_name(&HashMap::new(), "https://x.test/v1.2/files/2.0", "application/pdf"),
            "2.0.pdf"
        );
        assert_eq!(
            detect_file_name(
                &HashMap::new(),
                "https://x.test/files/v1.2",
                "application/zip"
            ),
            "v1.2.zip"
        );
        assert_eq!(
            ensure_extension("archive.tar.gz", "application/gzip"),
            "archive.tar.gz"
        );
        // Existing plausible extensions are kept, even when MIME disagrees (legacy CSV-as-Excel).
        assert_eq!(ensure_extension("report.PDF", "application/pdf"), "report.PDF");
        assert_eq!(ensure_extension("data.csv", "application/vnd.ms-excel"), "data.csv");
        assert_eq!(ensure_extension("blob", "application/x-unknown"), "blob.bin");
        assert_eq!(ensure_extension("blob.dat", "application/x-unknown"), "blob.dat");
        assert_eq!(ensure_extension("blob.", "image/png"), "blob.png");
        assert_eq!(ensure_extension(".env", "application/octet-stream"), ".env.bin");
    }

    #[test]
    fn pdf_response_without_suffix_gets_pdf_name() {
        // Mirrors object storage returning an opaque Content-Disposition name for a PDF.
        let raw = b"%PDF-1.4\n\x00\xff\xfe".to_vec();
        let token = "W0fepAJy3Nv-Gi7sdoHR0vnf_zsjtuPMcFP8seYX2";
        let port = serve_binary_once(
            raw.clone(),
            &format!(
                "Content-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"{}\"",
                token
            ),
        );
        let r = rt()
            .block_on(execute(&cfg("GET", port, &format!("/files/{}", token))))
            .unwrap();
        assert!(r.is_binary);
        assert_eq!(r.mime_type, "application/pdf");
        assert_eq!(r.file_name, format!("{}.pdf", token));
        assert_eq!(BASE64.decode(r.binary_base64.as_bytes()).unwrap(), raw);
    }

    #[test]
    fn binary_response_keeps_raw_bytes_and_file_name() {
        let raw: Vec<u8> = vec![
            0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0xFF, 0xFE,
            0x01, 0x02,
        ];
        let port = serve_binary_once(
            raw.clone(),
            "Content-Type: image/png\r\nContent-Disposition: attachment; filename=\"report screenshot.png\"",
        );
        let r = rt()
            .block_on(execute(&cfg("GET", port, "/files/download")))
            .unwrap();
        assert!(r.is_binary);
        assert_eq!(r.mime_type, "image/png");
        assert_eq!(r.file_name, "report screenshot.png");
        assert_eq!(r.body, "");
        assert_eq!(r.size, raw.len());
        assert_eq!(BASE64.decode(r.binary_base64.as_bytes()).unwrap(), raw);
        assert!(r.text_preview.starts_with('\u{FFFD}'), "preview: {:?}", r.text_preview);
        assert!(r.text_preview.contains("PNG"), "preview: {:?}", r.text_preview);
    }

    #[test]
    fn binary_response_uses_disposition_star_then_url_path() {
        let raw = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        let port = serve_binary_once(
            raw,
            "Content-Type: image/jpeg; charset=binary\r\nContent-Disposition: inline; filename*=UTF-8''%E7%85%A7%E7%89%87.jpg",
        );
        let r = rt()
            .block_on(execute(&cfg("GET", port, "/preview")))
            .unwrap();
        assert!(r.is_binary);
        assert_eq!(r.mime_type, "image/jpeg");
        assert_eq!(r.file_name, "照片.jpg");

        let port2 = serve_binary_once(
            vec![0x50, 0x4B, 0x03, 0x04, 0xFF, 0x00],
            "Content-Type: application/zip",
        );
        let r2 = rt()
            .block_on(execute(&cfg("GET", port2, "/static/release-v2.zip?token=1")))
            .unwrap();
        assert!(r2.is_binary);
        assert_eq!(r2.mime_type, "application/zip");
        assert_eq!(r2.file_name, "release-v2.zip");
    }

    #[test]
    fn textual_responses_stay_text() {
        let (port, _) = serve_once("{\"hello\":\"世界\"}".into(), "application/json; charset=utf-8");
        let r = rt().block_on(execute(&cfg("GET", port, "/json"))).unwrap();
        assert!(!r.is_binary);
        assert_eq!(r.body, "{\"hello\":\"世界\"}");
        assert_eq!(r.binary_base64, "");
        assert_eq!(r.mime_type, "application/json");

        // octet-stream that is actually UTF-8 text must keep the text view.
        let (port2, _) = serve_once("plain text".into(), "application/octet-stream");
        let r2 = rt().block_on(execute(&cfg("GET", port2, "/text"))).unwrap();
        assert!(!r2.is_binary);
        assert_eq!(r2.body, "plain text");
    }
}
