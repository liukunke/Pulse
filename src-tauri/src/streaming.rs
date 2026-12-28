//! Streaming protocols: Server-Sent Events (SSE) and WebSocket (WS).
//!
//! Both run as background tokio tasks that push incremental events to the
//! webview through the shared `stream-event` Tauri event. Each connection is
//! identified by a frontend-generated `streamId`; `stop_stream` / `ws_close`
//! tear a connection down on demand (tab close, mode switch, disconnect button).

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use futures_util::{SinkExt, StreamExt};
use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue},
    redirect::Policy,
    Url,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{
        client::IntoClientRequest,
        protocol::frame::coding::CloseCode,
        protocol::CloseFrame,
        Message,
    },
};

use crate::{
    commands::{apply_auth, build_request, now_iso, record_history, sanitize_config, uid},
    models::{HistoryEntry, KeyValueRow, RequestConfig, ResponseData},
};

/// Shared event name used to push stream updates to the frontend.
pub const STREAM_EVENT: &str = "stream-event";
const STREAM_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_SSE_LINE_BYTES: usize = 256 * 1024;
const MAX_SSE_EVENT_BYTES: usize = 1024 * 1024;
const MAX_SSE_PREVIEW_BYTES: usize = 8 * 1024;
const MAX_WS_TEXT_BYTES: usize = 5 * 1024 * 1024;
const MAX_WS_BINARY_PREVIEW_BYTES: usize = 64 * 1024;

// ---------------------------------------------------------------------------
// Hub state
// ---------------------------------------------------------------------------

#[derive(Clone, Default)]
pub struct StreamHub {
    sse: Arc<Mutex<HashMap<String, SseHandle>>>,
    ws: Arc<Mutex<HashMap<String, WsHandle>>>,
}

struct SseHandle {
    abort: tokio::task::AbortHandle,
    cancel: Arc<AtomicBool>,
    started: Instant,
}

struct WsHandle {
    tx: mpsc::UnboundedSender<WsOutbound>,
    cancel: Arc<AtomicBool>,
    abort: tokio::task::AbortHandle,
}

pub(crate) enum WsOutbound {
    Text(String),
    Close,
}

// ---------------------------------------------------------------------------
// SSE parser (incremental, spec-compliant framing)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct SseEvent {
    pub id: Option<String>,
    pub event: String,
    pub data: String,
    pub retry: Option<u64>,
    pub raw: String,
    pub at: String,
}

#[derive(Debug, Clone)]
pub enum SseItem {
    Event(SseEvent),
    Comment { text: String, raw: String, at: String },
}

pub struct SseParser {
    pending: Vec<u8>,
    line: String,
    line_truncated: bool,
    first_line: bool,
    skip_lf: bool,
    data: String,
    event_type: Option<String>,
    id_pending: Option<String>,
    last_id: Option<String>,
    retry: Option<u64>,
    raw: String,
    has_data: bool,
}

impl Default for SseParser {
    fn default() -> Self {
        Self::new()
    }
}

impl SseParser {
    pub fn new() -> Self {
        Self {
            pending: Vec::new(),
            line: String::new(),
            line_truncated: false,
            first_line: true,
            skip_lf: false,
            data: String::new(),
            event_type: None,
            id_pending: None,
            last_id: None,
            retry: None,
            raw: String::new(),
            has_data: false,
        }
    }

    /// Feed raw bytes; returns every complete event/comment decoded so far.
    /// Handles UTF-8 sequences and CRLF pairs split across chunk boundaries.
    pub fn feed(&mut self, chunk: &[u8]) -> Vec<SseItem> {
        let mut out = Vec::new();
        self.pending.extend_from_slice(chunk);
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(text) => {
                    let owned = text.to_string();
                    self.pending.clear();
                    self.process_text(&owned, &mut out);
                    break;
                }
                Err(err) => {
                    let valid = err.valid_up_to();
                    if valid > 0 {
                        let owned = std::str::from_utf8(&self.pending[..valid])
                            .unwrap()
                            .to_string();
                        self.process_text(&owned, &mut out);
                    }
                    match err.error_len() {
                        Some(bad) => {
                            // Invalid byte sequence: substitute and skip it (like browsers do).
                            self.process_text("\u{FFFD}", &mut out);
                            let rest = self.pending.split_off(valid + bad);
                            self.pending = rest;
                        }
                        None => {
                            // Incomplete multi-byte character: keep for the next chunk.
                            let rest = self.pending.split_off(valid);
                            self.pending = rest;
                            break;
                        }
                    }
                }
            }
        }
        out
    }

    /// End of stream: per the SSE spec an unterminated final block is discarded.
    pub fn finish(&mut self) -> Vec<SseItem> {
        self.pending.clear();
        self.line.clear();
        self.reset_block();
        Vec::new()
    }

    fn reset_block(&mut self) {
        self.data.clear();
        self.event_type = None;
        self.id_pending = None;
        self.retry = None;
        self.raw.clear();
        self.has_data = false;
    }

    fn process_text(&mut self, text: &str, out: &mut Vec<SseItem>) {
        for ch in text.chars() {
            if self.skip_lf {
                self.skip_lf = false;
                if ch == '\n' {
                    continue;
                }
            }
            match ch {
                '\r' => {
                    self.skip_lf = true;
                    self.end_line(out);
                }
                '\n' => self.end_line(out),
                _ => {
                    if self.line.len() < MAX_SSE_LINE_BYTES {
                        self.line.push(ch);
                    } else {
                        self.line_truncated = true;
                    }
                }
            }
        }
    }

    fn push_raw(&mut self, line: &str) {
        if self.raw.len() + line.len() + 1 <= MAX_SSE_EVENT_BYTES {
            self.raw.push_str(line);
            self.raw.push('\n');
        }
    }

    fn end_line(&mut self, out: &mut Vec<SseItem>) {
        let mut line = std::mem::take(&mut self.line);
        let truncated = self.line_truncated;
        self.line_truncated = false;
        if self.first_line {
            self.first_line = false;
            if let Some(stripped) = line.strip_prefix('\u{feff}') {
                line = stripped.to_string();
            }
        }
        if line.is_empty() {
            self.dispatch(out);
            return;
        }
        if let Some(rest) = line.strip_prefix(':') {
            let text = rest.strip_prefix(' ').unwrap_or(rest).to_string();
            self.push_raw(&line);
            out.push(SseItem::Comment {
                text,
                raw: line,
                at: now_iso(),
            });
            return;
        }
        let (field, value) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line.as_str(), ""),
        };
        match field {
            "data" => {
                self.has_data = true;
                if self.data.len() + value.len() + 1 <= MAX_SSE_EVENT_BYTES {
                    self.data.push_str(value);
                    self.data.push('\n');
                }
            }
            "event" => self.event_type = Some(value.to_string()),
            "id" => {
                if !value.contains('\0') {
                    self.id_pending = Some(value.to_string());
                }
            }
            "retry" => {
                if !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()) {
                    self.retry = value.parse().ok();
                }
            }
            _ => {}
        }
        if !truncated {
            self.push_raw(&line);
        }
    }

    fn dispatch(&mut self, out: &mut Vec<SseItem>) {
        if let Some(id) = self.id_pending.take() {
            self.last_id = if id.is_empty() { None } else { Some(id) };
        }
        if self.has_data {
            let mut data = std::mem::take(&mut self.data);
            if data.ends_with('\n') {
                data.pop();
            }
            let event = self
                .event_type
                .take()
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| "message".to_string());
            let raw = std::mem::take(&mut self.raw);
            out.push(SseItem::Event(SseEvent {
                id: self.last_id.clone(),
                event,
                data,
                retry: self.retry.take(),
                raw: raw.trim_end_matches('\n').to_string(),
                at: now_iso(),
            }));
        }
        self.has_data = false;
        self.data.clear();
        self.event_type = None;
        self.retry = None;
        self.raw.clear();
    }
}

// ---------------------------------------------------------------------------
// Signals and payload serialization
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub enum SseSignal {
    Open {
        status: u16,
        status_text: String,
        headers: HashMap<String, String>,
        url: String,
    },
    Item(SseItem),
    Closed {
        reason: &'static str,
        status: u16,
        status_text: String,
        elapsed_ms: u64,
        event_count: usize,
        bytes: usize,
        error: Option<String>,
        preview: Option<String>,
    },
}

#[derive(Debug, Clone)]
pub enum WsSignal {
    Open {
        url: String,
        headers: HashMap<String, String>,
    },
    Message {
        direction: &'static str,
        data_type: &'static str,
        text: String,
        bytes: usize,
        truncated: bool,
    },
    Closed {
        reason: &'static str,
        code: Option<u16>,
        reason_text: Option<String>,
        error: Option<String>,
        elapsed_ms: u64,
        sent_count: usize,
        received_count: usize,
        bytes: usize,
    },
}

pub fn sse_payload(stream_id: &str, signal: &SseSignal) -> Value {
    match signal {
        SseSignal::Open {
            status,
            status_text,
            headers,
            url,
        } => json!({
            "streamId": stream_id,
            "protocol": "sse",
            "kind": "open",
            "status": status,
            "statusText": status_text,
            "headers": headers,
            "url": url,
            "at": now_iso(),
        }),
        SseSignal::Item(SseItem::Event(ev)) => json!({
            "streamId": stream_id,
            "protocol": "sse",
            "kind": "event",
            "event": {
                "kind": "message",
                "id": ev.id,
                "event": ev.event,
                "data": ev.data,
                "retry": ev.retry,
                "raw": ev.raw,
                "at": ev.at,
            },
            "at": ev.at,
        }),
        SseSignal::Item(SseItem::Comment { text, raw, at }) => json!({
            "streamId": stream_id,
            "protocol": "sse",
            "kind": "comment",
            "text": text,
            "raw": raw,
            "at": at,
        }),
        SseSignal::Closed {
            reason,
            status,
            status_text,
            elapsed_ms,
            event_count,
            bytes,
            error,
            preview,
        } => json!({
            "streamId": stream_id,
            "protocol": "sse",
            "kind": "closed",
            "reason": reason,
            "status": status,
            "statusText": status_text,
            "elapsedMs": elapsed_ms,
            "eventCount": event_count,
            "bytes": bytes,
            "error": error,
            "preview": preview,
        }),
    }
}

pub fn ws_payload(stream_id: &str, signal: &WsSignal) -> Value {
    match signal {
        WsSignal::Open { url, headers } => json!({
            "streamId": stream_id,
            "protocol": "ws",
            "kind": "open",
            "status": 101,
            "statusText": "Switching Protocols",
            "headers": headers,
            "url": url,
            "at": now_iso(),
        }),
        WsSignal::Message {
            direction,
            data_type,
            text,
            bytes,
            truncated,
        } => json!({
            "streamId": stream_id,
            "protocol": "ws",
            "kind": "message",
            "direction": direction,
            "dataType": data_type,
            "text": text,
            "bytes": bytes,
            "truncated": truncated,
            "at": now_iso(),
        }),
        WsSignal::Closed {
            reason,
            code,
            reason_text,
            error,
            elapsed_ms,
            sent_count,
            received_count,
            bytes,
        } => json!({
            "streamId": stream_id,
            "protocol": "ws",
            "kind": "closed",
            "reason": reason,
            "code": code,
            "reasonText": reason_text,
            "error": error,
            "elapsedMs": elapsed_ms,
            "sentCount": sent_count,
            "receivedCount": received_count,
            "bytes": bytes,
        }),
    }
}

// ---------------------------------------------------------------------------
// SSE runner
// ---------------------------------------------------------------------------

fn streaming_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(STREAM_CONNECT_TIMEOUT)
        .redirect(Policy::limited(10))
        .build()
        .map_err(|e| e.to_string())
}

fn has_enabled_header(headers: &[KeyValueRow], name: &str) -> bool {
    headers
        .iter()
        .any(|row| row.enabled && row.key.trim().eq_ignore_ascii_case(name))
}

/// SSE requests are still plain HTTP GETs; add the conventional headers unless
/// the user already provided their own.
fn apply_sse_defaults(config: &mut RequestConfig) {
    if !has_enabled_header(&config.headers, "accept") {
        config.headers.push(KeyValueRow {
            id: uid(),
            key: "Accept".into(),
            value: "text/event-stream".into(),
            enabled: true,
        });
    }
    if !has_enabled_header(&config.headers, "cache-control") {
        config.headers.push(KeyValueRow {
            id: uid(),
            key: "Cache-Control".into(),
            value: "no-cache".into(),
            enabled: true,
        });
    }
}

fn collect_headers(headers: &HeaderMap) -> HashMap<String, String> {
    headers
        .iter()
        .map(|(k, v)| {
            (
                k.as_str().to_string(),
                v.to_str().unwrap_or("").to_string(),
            )
        })
        .collect()
}

fn sse_header(headers: &HashMap<String, String>, name: &str) -> String {
    headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.clone())
        .unwrap_or_default()
}

async fn read_preview(mut response: reqwest::Response, limit: usize) -> String {
    let mut buf = Vec::new();
    while buf.len() < limit {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                let take = limit - buf.len();
                buf.extend_from_slice(&chunk[..chunk.len().min(take)]);
                if chunk.len() >= take {
                    break;
                }
            }
            _ => break,
        }
    }
    String::from_utf8_lossy(&buf).into_owned()
}

fn emit_sse_closed(
    on_signal: &(dyn Fn(SseSignal) + Send + Sync),
    started: Instant,
    reason: &'static str,
    status: u16,
    status_text: String,
    event_count: usize,
    bytes: usize,
    error: Option<String>,
    preview: Option<String>,
) {
    on_signal(SseSignal::Closed {
        reason,
        status,
        status_text,
        elapsed_ms: started.elapsed().as_millis() as u64,
        event_count,
        bytes,
        error,
        preview,
    });
}

/// Drive an SSE request until the server closes the stream, an error occurs,
/// or the task is aborted via `cancel`.
pub async fn run_sse(
    client: &reqwest::Client,
    config: &RequestConfig,
    cancel: &AtomicBool,
    started: Instant,
    on_signal: &(dyn Fn(SseSignal) + Send + Sync),
) {
    let mut effective = config.clone();
    apply_sse_defaults(&mut effective);
    let request = match build_request(client, &effective) {
        Ok(req) => req,
        Err(err) => {
            emit_sse_closed(on_signal, started, "error", 0, String::new(), 0, 0, Some(err), None);
            return;
        }
    };
    let mut response = match request.send().await {
        Ok(resp) => resp,
        Err(err) => {
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            let message = if err.is_timeout() {
                format!("连接超时（{} 秒）", STREAM_CONNECT_TIMEOUT.as_secs())
            } else {
                format!("连接失败：{}", err)
            };
            emit_sse_closed(on_signal, started, "error", 0, String::new(), 0, 0, Some(message), None);
            return;
        }
    };

    let status_code = response.status().as_u16();
    let status_text = response.status().canonical_reason().unwrap_or("").to_string();
    let final_url = response.url().to_string();
    let headers = collect_headers(response.headers());
    on_signal(SseSignal::Open {
        status: status_code,
        status_text: status_text.clone(),
        headers: headers.clone(),
        url: final_url,
    });

    let content_type = sse_header(&headers, "content-type")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    if !(200..300).contains(&status_code) {
        let preview = read_preview(response, MAX_SSE_PREVIEW_BYTES).await;
        let error = format!("HTTP {} {}", status_code, status_text).trim().to_string();
        emit_sse_closed(
            on_signal,
            started,
            "http",
            status_code,
            status_text,
            0,
            0,
            Some(error),
            Some(preview),
        );
        return;
    }
    if content_type != "text/event-stream" {
        let preview = read_preview(response, MAX_SSE_PREVIEW_BYTES).await;
        let shown = if content_type.is_empty() {
            "缺失".to_string()
        } else {
            content_type.clone()
        };
        emit_sse_closed(
            on_signal,
            started,
            "error",
            status_code,
            status_text,
            0,
            0,
            Some(format!(
                "服务端未返回 SSE 流（Content-Type: {}），请确认地址返回 text/event-stream",
                shown
            )),
            Some(preview),
        );
        return;
    }

    let mut parser = SseParser::new();
    let mut bytes = 0usize;
    let mut event_count = 0usize;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        match response.chunk().await {
            Ok(Some(chunk)) => {
                bytes += chunk.len();
                for item in parser.feed(&chunk) {
                    if matches!(item, SseItem::Event(_)) {
                        event_count += 1;
                    }
                    on_signal(SseSignal::Item(item));
                }
            }
            Ok(None) => {
                for item in parser.finish() {
                    if matches!(item, SseItem::Event(_)) {
                        event_count += 1;
                    }
                    on_signal(SseSignal::Item(item));
                }
                break;
            }
            Err(err) => {
                if cancel.load(Ordering::Relaxed) {
                    return;
                }
                emit_sse_closed(
                    on_signal,
                    started,
                    "error",
                    status_code,
                    status_text,
                    0,
                    bytes,
                    Some(format!("读取流失败：{}", err)),
                    None,
                );
                return;
            }
        }
    }
    emit_sse_closed(
        on_signal,
        started,
        "completed",
        status_code,
        status_text,
        event_count,
        bytes,
        None,
        None,
    );
}

// ---------------------------------------------------------------------------
// WebSocket runner
// ---------------------------------------------------------------------------

/// Convert http(s) links to ws(s) so users can paste either form in WS mode.
pub fn normalize_ws_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请输入 WebSocket 地址".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") {
        Ok(format!("ws://{}", &trimmed["http://".len()..]))
    } else if lower.starts_with("https://") {
        Ok(format!("wss://{}", &trimmed["https://".len()..]))
    } else {
        Ok(trimmed.to_string())
    }
}

fn ws_request_parts(config: &RequestConfig) -> Result<(String, HeaderMap), String> {
    let converted = normalize_ws_url(&config.url)?;
    let mut url = Url::parse(&converted).map_err(|e| format!("URL 无效：{}", e))?;
    if url.scheme() != "ws" && url.scheme() != "wss" {
        return Err(format!(
            "WebSocket 仅支持 ws/wss 链接，当前协议：{}",
            url.scheme()
        ));
    }
    {
        let mut query = url.query_pairs_mut();
        for row in &config.params {
            if row.enabled && !row.key.is_empty() {
                query.append_pair(&row.key, &row.value);
            }
        }
    }
    let mut headers = HeaderMap::new();
    for row in &config.headers {
        if row.enabled && !row.key.is_empty() {
            if let (Ok(name), Ok(value)) = (
                HeaderName::from_bytes(row.key.as_bytes()),
                HeaderValue::from_bytes(row.value.as_bytes()),
            ) {
                headers.insert(name, value);
            }
        }
    }
    apply_auth(&mut url, &mut headers, &config.auth);
    Ok((url.to_string(), headers))
}

fn emit_ws_closed(
    on_signal: &(dyn Fn(WsSignal) + Send + Sync),
    started: Instant,
    reason: &'static str,
    error: Option<String>,
) {
    on_signal(WsSignal::Closed {
        reason,
        code: None,
        reason_text: None,
        error,
        elapsed_ms: started.elapsed().as_millis() as u64,
        sent_count: 0,
        received_count: 0,
        bytes: 0,
    });
}

/// Connect to a WebSocket endpoint and pump messages until either side closes.
/// Incoming frames are forwarded through `on_signal`; outgoing text/close
/// commands arrive on `outbound`.
pub async fn run_ws_session(
    url: String,
    headers: HeaderMap,
    cancel: Arc<AtomicBool>,
    started: Instant,
    mut outbound: mpsc::UnboundedReceiver<WsOutbound>,
    on_signal: &(dyn Fn(WsSignal) + Send + Sync),
) {
    let mut request = match url.as_str().into_client_request() {
        Ok(req) => req,
        Err(err) => {
            emit_ws_closed(on_signal, started, "error", Some(format!("握手请求无效：{}", err)));
            return;
        }
    };
    for (name, value) in headers.iter() {
        request.headers_mut().insert(name.clone(), value.clone());
    }

    let (socket, handshake_response) =
        match tokio::time::timeout(STREAM_CONNECT_TIMEOUT, connect_async(request)).await {
            Ok(Ok(pair)) => pair,
            Ok(Err(err)) => {
                emit_ws_closed(
                    on_signal,
                    started,
                    "error",
                    Some(format!("连接失败：{}", friendly_ws_error(&err))),
                );
                return;
            }
            Err(_) => {
                emit_ws_closed(
                    on_signal,
                    started,
                    "error",
                    Some(format!("连接超时（{} 秒）", STREAM_CONNECT_TIMEOUT.as_secs())),
                );
                return;
            }
        };

    on_signal(WsSignal::Open {
        url: url.clone(),
        headers: collect_headers(handshake_response.headers()),
    });

    let (mut write, mut read) = socket.split();
    let mut sent_count = 0usize;
    let mut received_count = 0usize;
    let mut bytes = 0usize;
    let mut close_code: Option<u16> = None;
    let mut close_reason: Option<String> = None;
    let mut error: Option<String> = None;

    let reason: &'static str = loop {
        tokio::select! {
            incoming = read.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        let text = text.to_string();
                        let size = text.len();
                        received_count += 1;
                        bytes += size;
                        on_signal(WsSignal::Message {
                            direction: "received",
                            data_type: "text",
                            text,
                            bytes: size,
                            truncated: false,
                        });
                    }
                    Some(Ok(Message::Binary(data))) => {
                        let size = data.len();
                        received_count += 1;
                        bytes += size;
                        let truncated = size > MAX_WS_BINARY_PREVIEW_BYTES;
                        let slice = if truncated { &data[..MAX_WS_BINARY_PREVIEW_BYTES] } else { &data[..] };
                        let text = BASE64.encode(slice);
                        on_signal(WsSignal::Message {
                            direction: "received",
                            data_type: "binary",
                            text,
                            bytes: size,
                            truncated,
                        });
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        let size = payload.len();
                        bytes += size;
                        on_signal(WsSignal::Message {
                            direction: "received",
                            data_type: "ping",
                            text: String::new(),
                            bytes: size,
                            truncated: false,
                        });
                        if let Err(err) = write.send(Message::Pong(payload)).await {
                            error = Some(format!("回复 Ping 失败：{}", err));
                            break "error";
                        }
                    }
                    Some(Ok(Message::Pong(payload))) => {
                        let size = payload.len();
                        bytes += size;
                        on_signal(WsSignal::Message {
                            direction: "received",
                            data_type: "pong",
                            text: String::new(),
                            bytes: size,
                            truncated: false,
                        });
                    }
                    Some(Ok(Message::Close(frame))) => {
                        if let Some(frame) = frame {
                            close_code = Some(u16::from(frame.code));
                            let text = frame.reason.to_string();
                            if !text.is_empty() {
                                close_reason = Some(text);
                            }
                        }
                        break "remote";
                    }
                    Some(Ok(Message::Frame(_))) => {}
                    Some(Err(err)) => {
                        error = Some(format!("连接异常：{}", err));
                        break "error";
                    }
                    None => break "remote",
                }
            }
            out = outbound.recv() => {
                match out {
                    Some(WsOutbound::Text(text)) => {
                        let size = text.len();
                        if let Err(err) = write.send(Message::Text(text.clone().into())).await {
                            error = Some(format!("发送失败：{}", err));
                            break "error";
                        }
                        sent_count += 1;
                        bytes += size;
                        on_signal(WsSignal::Message {
                            direction: "sent",
                            data_type: "text",
                            text,
                            bytes: size,
                            truncated: false,
                        });
                    }
                    Some(WsOutbound::Close) | None => {
                        let frame = CloseFrame {
                            code: CloseCode::Normal,
                            reason: "".into(),
                        };
                        let _ = write.send(Message::Close(Some(frame))).await;
                        break "cancelled";
                    }
                }
            }
        }
    };

    if cancel.load(Ordering::Relaxed) {
        return;
    }
    on_signal(WsSignal::Closed {
        reason,
        code: close_code,
        reason_text: close_reason,
        error,
        elapsed_ms: started.elapsed().as_millis() as u64,
        sent_count,
        received_count,
        bytes,
    });
}

fn friendly_ws_error(err: &tokio_tungstenite::tungstenite::Error) -> String {
    match err {
        tokio_tungstenite::tungstenite::Error::Http(resp) => {
            let status = resp.status();
            format!("握手被拒绝：HTTP {} {}", status.as_u16(), status.canonical_reason().unwrap_or(""))
                .trim()
                .to_string()
        }
        other => other.to_string(),
    }
}

// ---------------------------------------------------------------------------
// History helper
// ---------------------------------------------------------------------------

fn record_stream_history(
    app: &AppHandle,
    config: &RequestConfig,
    status: u16,
    status_text: &str,
    error: Option<String>,
) {
    let entry = HistoryEntry {
        id: uid(),
        at: now_iso(),
        status: 0,
        duration_ms: 0,
        error: None,
        config: config.clone(),
    };
    let result = ResponseData {
        status,
        status_text: status_text.to_string(),
        error,
        ..Default::default()
    };
    record_history(app, entry, &result);
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn start_sse(
    app: AppHandle,
    hub: State<'_, StreamHub>,
    stream_id: String,
    config: RequestConfig,
) -> Result<(), String> {
    let raw = config.url.trim();
    if raw.is_empty() {
        return Err("请输入 SSE 地址".into());
    }
    let parsed = Url::parse(raw).map_err(|e| format!("URL 无效：{}", e))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(format!(
                "SSE 仅支持 http/https 链接，当前协议：{}",
                other
            ))
        }
    }
    let client = streaming_client()?;
    let cancel = Arc::new(AtomicBool::new(false));
    let started = Instant::now();
    let hub_state = hub.inner().clone();
    let history_config = sanitize_config(&config);
    let recorded = Arc::new(AtomicBool::new(false));

    let sse_map = hub_state.sse.clone();
    let sse_task = sse_map.clone();
    let mut map = sse_map.lock().await;
    let app_task = app.clone();
    let sid = stream_id.clone();
    let cancel_task = cancel.clone();
    let recorded_task = recorded.clone();
    let task = tokio::spawn(async move {
        let emit_app = app_task.clone();
        let sid_emit = sid.clone();
        let on_signal = move |signal: SseSignal| {
            match &signal {
                SseSignal::Open { status, .. } => {
                    if !recorded_task.swap(true, Ordering::SeqCst) {
                        record_stream_history(&emit_app, &history_config, *status, "SSE", None);
                    }
                }
                SseSignal::Closed {
                    reason, error, ..
                } if *reason == "error" || *reason == "http" => {
                    if !recorded_task.swap(true, Ordering::SeqCst) {
                        record_stream_history(
                            &emit_app,
                            &history_config,
                            0,
                            "SSE",
                            error.clone(),
                        );
                    }
                }
                _ => {}
            }
            let _ = emit_app.emit(STREAM_EVENT, sse_payload(&sid_emit, &signal));
        };
        run_sse(&client, &config, cancel_task.as_ref(), started, &on_signal).await;
        let mut map = sse_task.lock().await;
        if map
            .get(&sid)
            .map(|h| Arc::ptr_eq(&h.cancel, &cancel_task))
            .unwrap_or(false)
        {
            map.remove(&sid);
        }
    });
    let abort = task.abort_handle();
    if let Some(old) = map.insert(
        stream_id,
        SseHandle {
            abort,
            cancel,
            started,
        },
    ) {
        old.cancel.store(true, Ordering::Relaxed);
        old.abort.abort();
    }
    Ok(())
}

#[tauri::command]
pub async fn stop_stream(
    app: AppHandle,
    hub: State<'_, StreamHub>,
    stream_id: String,
) -> Result<bool, String> {
    let removed = { hub.sse.lock().await.remove(&stream_id) };
    let Some(handle) = removed else {
        return Ok(false);
    };
    handle.cancel.store(true, Ordering::Relaxed);
    handle.abort.abort();
    let payload = sse_payload(
        &stream_id,
        &SseSignal::Closed {
            reason: "cancelled",
            status: 0,
            status_text: String::new(),
            elapsed_ms: handle.started.elapsed().as_millis() as u64,
            event_count: 0,
            bytes: 0,
            error: None,
            preview: None,
        },
    );
    let _ = app.emit(STREAM_EVENT, payload);
    Ok(true)
}

#[tauri::command]
pub async fn ws_connect(
    app: AppHandle,
    hub: State<'_, StreamHub>,
    stream_id: String,
    config: RequestConfig,
) -> Result<(), String> {
    let (ws_url, headers) = ws_request_parts(&config)?;
    let cancel = Arc::new(AtomicBool::new(false));
    let (tx, rx) = mpsc::unbounded_channel();
    let started = Instant::now();
    let hub_state = hub.inner().clone();
    let history_config = sanitize_config(&config);
    let recorded = Arc::new(AtomicBool::new(false));

    let ws_map = hub_state.ws.clone();
    let ws_task = ws_map.clone();
    let mut map = ws_map.lock().await;
    let app_task = app.clone();
    let sid = stream_id.clone();
    let cancel_task = cancel.clone();
    let recorded_task = recorded.clone();
    let task = tokio::spawn(async move {
        let emit_app = app_task.clone();
        let sid_emit = sid.clone();
        let on_signal = move |signal: WsSignal| {
            match &signal {
                WsSignal::Open { .. } => {
                    if !recorded_task.swap(true, Ordering::SeqCst) {
                        record_stream_history(&emit_app, &history_config, 101, "Switching Protocols", None);
                    }
                }
                WsSignal::Closed { reason, error, .. } if *reason == "error" => {
                    if !recorded_task.swap(true, Ordering::SeqCst) {
                        record_stream_history(&emit_app, &history_config, 0, "WS", error.clone());
                    }
                }
                _ => {}
            }
            let _ = emit_app.emit(STREAM_EVENT, ws_payload(&sid_emit, &signal));
        };
        run_ws_session(
            ws_url,
            headers,
            cancel_task.clone(),
            started,
            rx,
            &on_signal,
        )
        .await;
        let mut map = ws_task.lock().await;
        if map
            .get(&sid)
            .map(|h| Arc::ptr_eq(&h.cancel, &cancel_task))
            .unwrap_or(false)
        {
            map.remove(&sid);
        }
    });
    let abort = task.abort_handle();
    if let Some(old) = map.insert(
        stream_id,
        WsHandle {
            tx,
            cancel,
            abort,
        },
    ) {
        old.cancel.store(true, Ordering::Relaxed);
        old.abort.abort();
    }
    Ok(())
}

#[tauri::command]
pub async fn ws_send(
    hub: State<'_, StreamHub>,
    stream_id: String,
    text: String,
) -> Result<bool, String> {
    if text.len() > MAX_WS_TEXT_BYTES {
        return Err(format!(
            "消息大小超过 {} MB 上限",
            MAX_WS_TEXT_BYTES / 1024 / 1024
        ));
    }
    let map = hub.ws.lock().await;
    let Some(handle) = map.get(&stream_id) else {
        return Err("连接已关闭，无法发送".into());
    };
    handle
        .tx
        .send(WsOutbound::Text(text))
        .map_err(|_| "连接已关闭，无法发送".to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn ws_close(
    hub: State<'_, StreamHub>,
    stream_id: String,
) -> Result<bool, String> {
    let map = hub.ws.lock().await;
    let Some(handle) = map.get(&stream_id) else {
        return Ok(false);
    };
    Ok(handle.tx.send(WsOutbound::Close).is_ok())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Mutex as StdMutex;
    use std::thread;

    fn sse_config(url: String) -> RequestConfig {
        RequestConfig {
            method: "GET".into(),
            url,
            stream_mode: "sse".into(),
            ..Default::default()
        }
    }

    fn ws_config(url: String) -> RequestConfig {
        RequestConfig {
            method: "GET".into(),
            url,
            stream_mode: "ws".into(),
            ..Default::default()
        }
    }

    #[test]
    fn sse_parser_handles_chunk_boundaries_and_fields() {
        let mut parser = SseParser::new();
        let raw = concat!(
            "\u{feff}: keep-alive\r\n\r\n",
            "id: 1\r\nevent: update\r\ndata: {\"n\":1}\r\n\r\n",
            "data: first line\ndata: 第二行\n\n",
            "id: 2\nretry: 1500\ndata: 带 id 与 retry\n\n",
            "data:续行事件\n\n",
        );
        let bytes = raw.as_bytes();
        // Feed one byte at a time: exercises UTF-8, CRLF and line splits.
        let mut items = Vec::new();
        for b in bytes {
            items.extend(parser.feed(std::slice::from_ref(b)));
        }
        items.extend(parser.finish());

        let comments: Vec<_> = items
            .iter()
            .filter_map(|i| match i {
                SseItem::Comment { text, .. } => Some(text.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(comments, vec!["keep-alive".to_string()]);

        let events: Vec<_> = items
            .iter()
            .filter_map(|i| match i {
                SseItem::Event(ev) => Some(ev.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(events.len(), 4, "events: {:?}", events);

        assert_eq!(events[0].id.as_deref(), Some("1"));
        assert_eq!(events[0].event, "update");
        assert_eq!(events[0].data, "{\"n\":1}");
        assert_eq!(events[0].retry, None);
        assert!(events[0].raw.contains("data: {\"n\":1}"));

        assert_eq!(events[1].event, "message");
        assert_eq!(events[1].id.as_deref(), Some("1"), "id persists across blocks");
        assert_eq!(events[1].data, "first line\n第二行");

        assert_eq!(events[2].id.as_deref(), Some("2"));
        assert_eq!(events[2].retry, Some(1500));
        assert_eq!(events[2].data, "带 id 与 retry");

        assert_eq!(events[3].data, "续行事件");
    }

    #[test]
    fn sse_parser_discards_unterminated_tail_and_keeps_data_only_dispatch() {
        let mut parser = SseParser::new();
        let items = parser.feed(b"data: no blank line at eof");
        assert!(items.is_empty());
        parser.finish();

        // event/retry fields without data must not emit a message event.
        let items = parser.feed(b"event: ping\nretry: 100\n\n");
        assert!(items.is_empty(), "unexpected: {:?}", items);

        // Lone CR line endings are valid per the SSE spec.
        let items = parser.feed(b"data: cr-only\r\r");
        assert_eq!(items.len(), 1);
        match &items[0] {
            SseItem::Event(ev) => assert_eq!(ev.data, "cr-only"),
            other => panic!("unexpected item: {:?}", other),
        }
        parser.finish();
    }

    #[test]
    fn stream_payload_shapes_match_frontend_contract() {
        let open = sse_payload(
            "s1",
            &SseSignal::Open {
                status: 200,
                status_text: "OK".into(),
                headers: HashMap::from([("content-type".into(), "text/event-stream".into())]),
                url: "http://x/sse".into(),
            },
        );
        assert_eq!(open["streamId"], "s1");
        assert_eq!(open["protocol"], "sse");
        assert_eq!(open["kind"], "open");
        assert_eq!(open["status"], 200);
        assert_eq!(open["statusText"], "OK");
        assert_eq!(open["headers"]["content-type"], "text/event-stream");

        let event = sse_payload(
            "s1",
            &SseSignal::Item(SseItem::Event(SseEvent {
                id: Some("7".into()),
                event: "update".into(),
                data: "{\"a\":1}".into(),
                retry: Some(3000),
                raw: "id: 7\nevent: update\ndata: {\"a\":1}".into(),
                at: "2026-01-01T00:00:00.000Z".into(),
            })),
        );
        assert_eq!(event["kind"], "event");
        assert_eq!(event["event"]["kind"], "message");
        assert_eq!(event["event"]["id"], "7");
        assert_eq!(event["event"]["event"], "update");
        assert_eq!(event["event"]["data"], "{\"a\":1}");
        assert_eq!(event["event"]["retry"], 3000);

        let closed = sse_payload(
            "s1",
            &SseSignal::Closed {
                reason: "completed",
                status: 200,
                status_text: "OK".into(),
                elapsed_ms: 12,
                event_count: 2,
                bytes: 99,
                error: None,
                preview: None,
            },
        );
        assert_eq!(closed["kind"], "closed");
        assert_eq!(closed["reason"], "completed");
        assert_eq!(closed["elapsedMs"], 12);

        let ws_open = ws_payload(
            "w1",
            &WsSignal::Open {
                url: "ws://x/ws".into(),
                headers: HashMap::new(),
            },
        );
        assert_eq!(ws_open["protocol"], "ws");
        assert_eq!(ws_open["kind"], "open");
        assert_eq!(ws_open["status"], 101);

        let msg = ws_payload(
            "w1",
            &WsSignal::Message {
                direction: "received",
                data_type: "text",
                text: "hi".into(),
                bytes: 2,
                truncated: false,
            },
        );
        assert_eq!(msg["kind"], "message");
        assert_eq!(msg["direction"], "received");
        assert_eq!(msg["dataType"], "text");

        let ws_closed = ws_payload(
            "w1",
            &WsSignal::Closed {
                reason: "remote",
                code: Some(1000),
                reason_text: Some("bye".into()),
                error: None,
                elapsed_ms: 30,
                sent_count: 1,
                received_count: 2,
                bytes: 40,
            },
        );
        assert_eq!(ws_closed["kind"], "closed");
        assert_eq!(ws_closed["code"], 1000);
        assert_eq!(ws_closed["sentCount"], 1);
        assert_eq!(ws_closed["receivedCount"], 2);
    }

    #[test]
    fn normalize_ws_url_rewrites_http_schemes() {
        assert_eq!(normalize_ws_url("http://a.test/ws").unwrap(), "ws://a.test/ws");
        assert_eq!(
            normalize_ws_url("  https://a.test/ws?x=1 ").unwrap(),
            "wss://a.test/ws?x=1"
        );
        assert_eq!(normalize_ws_url("wss://a.test/ws").unwrap(), "wss://a.test/ws");
        assert_eq!(normalize_ws_url("ftp://a.test").unwrap(), "ftp://a.test");
        assert!(normalize_ws_url("   ").is_err());

        let mut cfg = ws_config("https://a.test/socket".into());
        cfg.params.push(KeyValueRow {
            id: "1".into(),
            key: "token".into(),
            value: "abc".into(),
            enabled: true,
        });
        cfg.headers.push(KeyValueRow {
            id: "2".into(),
            key: "Origin".into(),
            value: "https://app.test".into(),
            enabled: true,
        });
        cfg.auth = crate::models::AuthConfig {
            auth_type: "bearer".into(),
            token: "secret".into(),
            ..Default::default()
        };
        let (url, headers) = ws_request_parts(&cfg).unwrap();
        assert_eq!(url, "wss://a.test/socket?token=abc");
        assert_eq!(headers.get("origin").unwrap(), "https://app.test");
        assert_eq!(headers.get("authorization").unwrap(), "Bearer secret");

        let mut bad = ws_config("ftp://a.test/x".into());
        bad.stream_mode = "ws".into();
        assert!(ws_request_parts(&bad).unwrap_err().contains("ws/wss"));
    }

    /// Minimal HTTP server used to exercise run_sse end to end over a real socket.
    fn spawn_sse_server(response_head: String, chunks: Vec<String>) -> (u16, Arc<StdMutex<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = Arc::new(StdMutex::new(String::new()));
        let seen_server = seen.clone();
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            *seen_server.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).into_owned();
            stream.write_all(response_head.as_bytes()).unwrap();
            for chunk in chunks {
                thread::sleep(Duration::from_millis(20));
                if stream.write_all(chunk.as_bytes()).is_err() {
                    break;
                }
                let _ = stream.flush();
            }
        });
        (port, seen)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn sse_end_to_end_streams_events_and_adds_default_headers() {
        let (port, seen) = spawn_sse_server(
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n".into(),
            vec![
                ": heartbeat\n\n".into(),
                "id: 1\nevent: tick\ndata: {\"n\":1}\n\n".into(),
                "data: 第二\n".into(),
                "data: 行\n\n".into(),
            ],
        );
        let signals: Arc<StdMutex<Vec<SseSignal>>> = Arc::new(StdMutex::new(Vec::new()));
        let sink = signals.clone();
        let client = streaming_client().unwrap();
        let cfg = sse_config(format!("http://127.0.0.1:{}/events", port));
        let started = Instant::now();
        run_sse(&client, &cfg, &AtomicBool::new(false), started, &|signal| {
            sink.lock().unwrap().push(signal);
        })
        .await;

        let request = seen.lock().unwrap().to_lowercase();
        assert!(request.contains("accept: text/event-stream"), "request: {}", request);
        assert!(request.contains("cache-control: no-cache"), "request: {}", request);

        let list = signals.lock().unwrap();
        assert!(matches!(&list[0], SseSignal::Open { status: 200, .. }));
        let events: Vec<_> = list
            .iter()
            .filter_map(|s| match s {
                SseSignal::Item(SseItem::Event(ev)) => Some(ev.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].event, "tick");
        assert_eq!(events[0].id.as_deref(), Some("1"));
        assert_eq!(events[0].data, "{\"n\":1}");
        assert_eq!(events[1].data, "第二\n行");
        let comments = list
            .iter()
            .filter(|s| matches!(s, SseSignal::Item(SseItem::Comment { text, .. }) if text == "heartbeat"))
            .count();
        assert_eq!(comments, 1);
        match list.last().unwrap() {
            SseSignal::Closed {
                reason,
                event_count,
                bytes,
                error,
                ..
            } => {
                assert_eq!(*reason, "completed");
                assert_eq!(*event_count, 2);
                assert!(*bytes > 0);
                assert!(error.is_none());
            }
            other => panic!("unexpected last signal: {:?}", other),
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn sse_rejects_non_stream_responses_with_preview() {
        let (port, _) = spawn_sse_server(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n".into(),
            vec!["{\"error\":\"not sse\"}".into()],
        );
        let signals: Arc<StdMutex<Vec<SseSignal>>> = Arc::new(StdMutex::new(Vec::new()));
        let sink = signals.clone();
        let client = streaming_client().unwrap();
        let cfg = sse_config(format!("http://127.0.0.1:{}/json", port));
        run_sse(&client, &cfg, &AtomicBool::new(false), Instant::now(), &|signal| {
            sink.lock().unwrap().push(signal);
        })
        .await;
        let list = signals.lock().unwrap();
        match list.last().unwrap() {
            SseSignal::Closed {
                reason,
                error,
                preview,
                ..
            } => {
                assert_eq!(*reason, "error");
                let message = error.clone().unwrap_or_default();
                assert!(message.contains("text/event-stream"), "error: {}", message);
                assert!(preview.clone().unwrap_or_default().contains("not sse"));
            }
            other => panic!("unexpected signal: {:?}", other),
        }

        let (port2, _) = spawn_sse_server(
            "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n".into(),
            vec!["{\"message\":\"missing token\"}".into()],
        );
        let signals2: Arc<StdMutex<Vec<SseSignal>>> = Arc::new(StdMutex::new(Vec::new()));
        let sink2 = signals2.clone();
        let cfg2 = sse_config(format!("http://127.0.0.1:{}/protected", port2));
        run_sse(&client, &cfg2, &AtomicBool::new(false), Instant::now(), &|signal| {
            sink2.lock().unwrap().push(signal);
        })
        .await;
        let list2 = signals2.lock().unwrap();
        match list2.last().unwrap() {
            SseSignal::Closed {
                reason, status, error, preview, ..
            } => {
                assert_eq!(*reason, "http");
                assert_eq!(*status, 401);
                assert!(error.clone().unwrap_or_default().contains("401"));
                assert!(preview.clone().unwrap_or_default().contains("missing token"));
            }
            other => panic!("unexpected signal: {:?}", other),
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn websocket_echo_send_receive_and_close() {
        use tokio::net::TcpListener as TokioListener;

        let listener = TokioListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
            while let Some(item) = ws.next().await {
                match item.unwrap() {
                    Message::Text(text) => {
                        ws.send(Message::Text(text)).await.unwrap();
                    }
                    Message::Close(_) => break,
                    _ => {}
                }
            }
        });

        let signals: Arc<StdMutex<Vec<WsSignal>>> = Arc::new(StdMutex::new(Vec::new()));
        let (tx, rx) = mpsc::unbounded_channel();
        let sink = signals.clone();
        let cancel = Arc::new(AtomicBool::new(false));
        let task = tokio::spawn(async move {
            run_ws_session(
                format!("ws://127.0.0.1:{}/echo", port),
                HeaderMap::new(),
                cancel,
                Instant::now(),
                rx,
                &|signal| sink.lock().unwrap().push(signal),
            )
            .await;
        });

        // Wait for the open event before sending.
        for _ in 0..100 {
            if signals.lock().unwrap().iter().any(|s| matches!(s, WsSignal::Open { .. })) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tx.send(WsOutbound::Text("你好 WS".into())).unwrap();
        for _ in 0..100 {
            if signals.lock().unwrap().iter().any(|s| matches!(s, WsSignal::Message { direction: "received", .. })) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        tx.send(WsOutbound::Close).unwrap();
        task.await.unwrap();
        server.await.unwrap();

        let list = signals.lock().unwrap();
        assert!(matches!(&list[0], WsSignal::Open { .. }));
        let sent = list
            .iter()
            .find(|s| matches!(s, WsSignal::Message { direction: "sent", data_type: "text", text, .. } if text == "你好 WS"));
        assert!(sent.is_some(), "signals: {:?}", list);
        let received = list
            .iter()
            .find(|s| matches!(s, WsSignal::Message { direction: "received", data_type: "text", text, .. } if text == "你好 WS"));
        assert!(received.is_some(), "signals: {:?}", list);
        match list.last().unwrap() {
            WsSignal::Closed {
                reason,
                sent_count,
                received_count,
                error,
                ..
            } => {
                assert_eq!(*reason, "cancelled");
                assert_eq!(*sent_count, 1);
                assert_eq!(*received_count, 1);
                assert!(error.is_none());
            }
            other => panic!("unexpected last signal: {:?}", other),
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn websocket_connect_failure_reports_error() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);

        let signals: Arc<StdMutex<Vec<WsSignal>>> = Arc::new(StdMutex::new(Vec::new()));
        let (_tx, rx) = mpsc::unbounded_channel();
        let sink = signals.clone();
        run_ws_session(
            format!("ws://127.0.0.1:{}/ws", port),
            HeaderMap::new(),
            Arc::new(AtomicBool::new(false)),
            Instant::now(),
            rx,
            &|signal| sink.lock().unwrap().push(signal),
        )
        .await;
        let list = signals.lock().unwrap();
        assert_eq!(list.len(), 1);
        match &list[0] {
            WsSignal::Closed { reason, error, .. } => {
                assert_eq!(*reason, "error");
                assert!(error.is_some());
            }
            other => panic!("unexpected signal: {:?}", other),
        }
    }
}
