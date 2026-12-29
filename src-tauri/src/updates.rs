//! In-app update checking and installation backed by `tauri-plugin-updater`.
//!
//! The default endpoint points to the GitHub Releases `latest.json` manifest.
//! Users can override the manifest URL in Settings; both paths reuse the same
//! minisign public key and signature verification before installation. Progress
//! is pushed to the webview through the `update-progress` Tauri event.

use reqwest::{StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::commands::{read_json_object, write_json_object};

const UPDATE_CONFIG_FILE: &str = "update_config.json";
const UPDATE_PROGRESS_EVENT: &str = "update-progress";
const CHECK_TIMEOUT_SECS: u64 = 15;

/// Persisted user preferences for update checks.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateConfig {
    pub auto_check: bool,
    /// Empty string means use the endpoint from `tauri.conf.json` (GitHub Releases).
    pub endpoint: String,
    pub skipped_version: String,
}

impl Default for UpdateConfig {
    fn default() -> Self {
        Self {
            auto_check: true,
            endpoint: String::new(),
            skipped_version: String::new(),
        }
    }
}

/// Update metadata returned to the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub version: String,
    pub date: Option<String>,
    pub notes: String,
    pub download_url: String,
    pub custom_endpoint: bool,
}

/// Install the process-wide rustls crypto provider required by the updater's
/// `reqwest 0.13` client (which uses `rustls-no-provider`). Idempotent.
#[allow(deprecated)]
pub(crate) fn install_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

pub(crate) fn get_update_config(app: &AppHandle) -> UpdateConfig {
    read_json_object::<UpdateConfig>(app, UPDATE_CONFIG_FILE)
}

/// Validate a user-supplied manifest URL; http/https only.
pub(crate) fn normalize_endpoint(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "更新地址不是有效的 URL".to_string())?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err("更新地址仅支持 http:// 或 https://".to_string());
    }
    if parsed.host_str().is_none() {
        return Err("更新地址缺少主机名".to_string());
    }
    Ok(trimmed.to_string())
}

/// Translate updater errors into actionable Chinese messages.
///
/// Note: `tauri-plugin-updater` uses `ReleaseNotFound` ("Could not fetch a valid
/// release JSON from the remote") when the endpoint returns a non-2xx status such
/// as 404. That means the manifest could not be fetched at all, NOT that the
/// manifest is missing a platform entry, so it must be classified separately from
/// `TargetNotFound` / `TargetsNotFound`.
pub(crate) fn friendly_update_error(err: &str) -> String {
    let lower = err.to_lowercase();
    if lower.contains("timed out") || lower.contains("timeout") {
        "检查更新超时，请检查网络后重试".to_string()
    } else if lower.contains("dns") || lower.contains("connect") || lower.contains("error sending request") {
        "无法连接更新服务器，请检查网络或更新地址".to_string()
    } else if lower.contains("signature") || lower.contains("verify") || lower.contains("public key")
        || lower.contains("signed version") || lower.contains("minisign")
    {
        "更新包签名校验失败，已拒绝安装".to_string()
    } else if lower.contains("was not found in the response `platforms` object")
        || lower.contains("none of the fallback platforms")
        || lower.contains("target not found")
        || (lower.contains("platform") && lower.contains("not found"))
    {
        "更新清单中没有适用于当前系统的发行包".to_string()
    } else if lower.contains("could not fetch a valid release json")
        || lower.contains("http ")
        || lower.contains("404")
    {
        "无法获取更新清单，请检查网络或更新地址（确认 GitHub Release 已正式发布）".to_string()
    } else if lower.contains("json") || lower.contains("decod") || lower.contains("expected value") {
        "更新清单格式无效".to_string()
    } else {
        format!("更新失败：{}", err)
    }
}

fn to_info(update: &Update, custom_endpoint: bool) -> UpdateInfo {
    UpdateInfo {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        date: update.date.map(|d| d.to_string()),
        notes: update.body.clone().unwrap_or_default(),
        download_url: update.download_url.to_string(),
        custom_endpoint,
    }
}

/// Resolve an available update using either the configured default endpoints
/// or a custom `latest.json` manifest URL.
async fn resolve_update(app: &AppHandle) -> Result<Option<(Update, bool)>, String> {
    let updater = app
        .updater()
        .map_err(|e| friendly_update_error(&e.to_string()))?;
    let config = get_update_config(app);
    let custom = match normalize_endpoint(&config.endpoint) {
        Ok(value) => value,
        Err(e) => return Err(e),
    };

    if custom.is_empty() {
        let update = tokio::time::timeout(
            Duration::from_secs(CHECK_TIMEOUT_SECS),
            updater.check(),
        )
        .await
        .map_err(|_| "检查更新超时，请检查网络后重试".to_string())?
        .map_err(|e| friendly_update_error(&e.to_string()))?;
        return Ok(update.map(|u| (u, false)));
    }

    // Custom manifest: fetch the JSON and reuse the official version comparator,
    // target selection and minisign public key through `restore_update`.
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(CHECK_TIMEOUT_SECS))
        .build()
        .map_err(|e| friendly_update_error(&e.to_string()))?;
    let response = client
        .get(&custom)
        .send()
        .await
        .map_err(|e| friendly_update_error(&e.to_string()))?;
    if response.status() == StatusCode::NO_CONTENT {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(format!("更新服务器返回 HTTP {}", response.status().as_u16()));
    }
    let raw: serde_json::Value = response
        .json()
        .await
        .map_err(|e| friendly_update_error(&e.to_string()))?;
    let update = updater
        .restore_update(raw)
        .map_err(|e| friendly_update_error(&e.to_string()))?;
    Ok(update.map(|u| (u, true)))
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    Ok(resolve_update(&app).await?.map(|(u, custom)| to_info(&u, custom)))
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<bool, String> {
    let Some((update, _)) = resolve_update(&app).await? else {
        return Ok(false);
    };
    let downloaded = Arc::new(AtomicU64::new(0));
    let on_chunk = {
        let emitter = app.clone();
        let downloaded = downloaded.clone();
        move |chunk: usize, total: Option<u64>| {
            let bytes = downloaded.fetch_add(chunk as u64, Ordering::Relaxed) + chunk as u64;
            let percent = total.map(|len| {
                if len == 0 {
                    100u8
                } else {
                    ((bytes * 100) / len).min(100) as u8
                }
            });
            let _ = emitter.emit(
                UPDATE_PROGRESS_EVENT,
                json!({
                    "downloaded": bytes,
                    "total": total,
                    "percent": percent,
                }),
            );
        }
    };
    let on_finish = {
        let emitter = app.clone();
        let downloaded = downloaded.clone();
        move || {
            let bytes = downloaded.load(Ordering::Relaxed);
            let _ = emitter.emit(
                UPDATE_PROGRESS_EVENT,
                json!({ "downloaded": bytes, "total": bytes, "percent": 100 }),
            );
        }
    };
    update
        .download_and_install(on_chunk, on_finish)
        .await
        .map_err(|e| friendly_update_error(&e.to_string()))?;
    Ok(true)
}

#[tauri::command]
pub fn get_update_settings(app: AppHandle) -> UpdateConfig {
    get_update_config(&app)
}

#[tauri::command]
pub fn save_update_settings(app: AppHandle, config: UpdateConfig) -> Result<bool, String> {
    let normalized = UpdateConfig {
        auto_check: config.auto_check,
        endpoint: normalize_endpoint(&config.endpoint)?,
        skipped_version: config.skipped_version.trim().to_string(),
    };
    write_json_object(&app, UPDATE_CONFIG_FILE, &normalized)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_config_defaults_to_auto_check_with_default_endpoint() {
        let cfg = UpdateConfig::default();
        assert!(cfg.auto_check);
        assert!(cfg.endpoint.is_empty());
        assert!(cfg.skipped_version.is_empty());
    }

    #[test]
    fn normalize_endpoint_accepts_http_https_and_rejects_others() {
        assert_eq!(normalize_endpoint("  ").unwrap(), "");
        assert_eq!(
            normalize_endpoint(" https://example.com/latest.json ").unwrap(),
            "https://example.com/latest.json"
        );
        assert_eq!(
            normalize_endpoint("http://127.0.0.1:17890/latest.json").unwrap(),
            "http://127.0.0.1:17890/latest.json"
        );
        assert!(normalize_endpoint("file:///C:/latest.json").is_err());
        assert!(normalize_endpoint("not a url").is_err());
        assert!(normalize_endpoint("https://").is_err());
    }

    #[test]
    fn friendly_update_error_covers_network_signature_and_manifest_cases() {
        assert!(friendly_update_error("request timed out").contains("超时"));
        assert!(friendly_update_error("error sending request").contains("无法连接"));
        assert!(friendly_update_error("invalid signature").contains("签名"));
        assert!(friendly_update_error("target not found").contains("发行包"));
        assert!(friendly_update_error(
            "the platform `windows-x86_64` was not found in the response `platforms` object"
        )
        .contains("发行包"));
        assert!(friendly_update_error(
            "None of the fallback platforms `[\"windows-x86_64-nsis\", \"windows-x86_64\"]` were found in the response `platforms` object"
        )
        .contains("发行包"));
        // A 404 or retired repository yields ReleaseNotFound, not a missing platform entry.
        let fetch_err = friendly_update_error("Could not fetch a valid release JSON from the remote");
        assert!(fetch_err.contains("无法获取更新清单"));
        assert!(!fetch_err.contains("发行包"));
        assert!(friendly_update_error("expected value at line 1").contains("格式无效"));
        assert!(friendly_update_error("something else").contains("something else"));
    }

    #[test]
    fn update_info_serializes_to_camel_case() {
        let info = UpdateInfo {
            current_version: "0.1.0".into(),
            version: "0.2.0".into(),
            date: Some("2026-12-28T00:00:00Z".into()),
            notes: "新增自动更新".into(),
            download_url: "https://example.com/setup.exe".into(),
            custom_endpoint: false,
        };
        let value = serde_json::to_value(&info).unwrap();
        assert_eq!(value["currentVersion"], "0.1.0");
        assert_eq!(value["downloadUrl"], "https://example.com/setup.exe");
        assert_eq!(value["customEndpoint"], false);
    }

    /// Build a headless mock Tauri app using the real config (pubkey + version).
    #[cfg(test)]
    fn mock_updater_app() -> tauri::App<tauri::test::MockRuntime> {
        install_crypto_provider();
        tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(tauri::generate_context!())
            .expect("build mock app handle for updater")
    }

    /// Manual end-to-end check against a local update server on 127.0.0.1:17890.
    /// Run with: `cargo test --lib updates::tests -- --ignored --nocapture`
    #[test]
    #[ignore = "requires local update server at 127.0.0.1:17890"]
    fn custom_manifest_signature_verified_end_to_end() {
        let app = mock_updater_app();
        let updater = app.handle().updater().expect("updater instance");
        let runtime = tokio::runtime::Runtime::new().expect("tokio runtime");
        runtime.block_on(async {
            let client = reqwest::Client::new();
            let raw: serde_json::Value = client
                .get("http://127.0.0.1:17890/latest.json")
                .send()
                .await
                .expect("fetch manifest")
                .json()
                .await
                .expect("parse manifest");
            let update = updater
                .restore_update(raw)
                .expect("restore update")
                .expect("0.9.9 newer than current 0.2.0");
            assert_eq!(update.version, "0.9.9");
            assert_eq!(update.current_version, "0.2.0");
            let mut downloaded = 0u64;
            let bytes = update
                .download(
                    |chunk, _| downloaded += chunk as u64,
                    || {},
                )
                .await
                .expect("download and minisign verification succeed");
            assert_eq!(downloaded as usize, bytes.len());
            assert!(bytes.len() > 2_000_000);
        });
    }

    #[test]
    #[ignore = "requires local update server at 127.0.0.1:17890"]
    fn tampered_signature_is_rejected() {
        let app = mock_updater_app();
        let updater = app.handle().updater().expect("updater instance");
        let runtime = tokio::runtime::Runtime::new().expect("tokio runtime");
        runtime.block_on(async {
            let mut raw: serde_json::Value = reqwest::Client::new()
                .get("http://127.0.0.1:17890/latest.json")
                .send()
                .await
                .expect("fetch manifest")
                .json()
                .await
                .expect("parse manifest");
            raw["platforms"]["windows-x86_64"]["signature"] =
                serde_json::Value::String("dW50cnVzdGVkIGNvbW1lbnQ6IHRhbXBlcmVk".into());
            let update = updater
                .restore_update(raw)
                .expect("restore update")
                .expect("0.9.9 newer than current 0.2.0");
            let err = update
                .download(|_, _| {}, || {})
                .await
                .expect_err("tampered signature must fail verification");
            let message = err.to_string().to_lowercase();
            assert!(
                message.contains("signature")
                    || message.contains("verify")
                    || message.contains("minisign")
                    || message.contains("encoding"),
                "unexpected error: {err}"
            );
        });
    }
}
