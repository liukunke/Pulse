use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct KeyValueRow {
    pub id: String,
    pub key: String,
    pub value: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AuthConfig {
    #[serde(rename = "type")]
    pub auth_type: String,
    pub api_key_name: String,
    pub api_key_value: String,
    pub api_key_in: String,
    pub username: String,
    pub password: String,
    pub token: String,
}

/// One field of a `multipart/form-data` request body. File contents are sent
/// as base64 over IPC and intentionally never persisted to history/collections.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MultipartField {
    pub id: String,
    pub key: String,
    /// "text" or "file"
    pub field_type: String,
    pub value: String,
    pub file_name: String,
    pub file_mime: String,
    pub file_size: usize,
    pub file_base64: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RequestConfig {
    pub method: String,
    pub url: String,
    pub params: Vec<KeyValueRow>,
    pub headers: Vec<KeyValueRow>,
    pub body_mode: String,
    pub body: String,
    /// Key/value rows for `application/x-www-form-urlencoded` bodies.
    pub url_encoded_fields: Vec<KeyValueRow>,
    pub form_data: Vec<MultipartField>,
    pub auth: AuthConfig,
    /// "http" (default), "sse" (Server-Sent Events), "ws" (WebSocket) or "amqp" (RabbitMQ).
    pub stream_mode: String,
    /// RabbitMQ publish/get/consume settings; `url` holds the amqp(s):// URI.
    pub mq: MqConfig,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MqConfig {
    /// "publish" (default), "get" or "consume".
    pub operation: String,
    pub exchange: String,
    pub routing_key: String,
    pub queue: String,
    pub content_type: String,
    pub persistent: bool,
    pub priority: Option<u8>,
    pub expiration: String,
    pub correlation_id: String,
    pub reply_to: String,
    pub headers: Vec<KeyValueRow>,
    pub body: String,
    /// Auto-ack (AMQP no_ack) for consume/get.
    pub auto_ack: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ResponseData {
    pub ok: bool,
    pub status: u16,
    pub status_text: String,
    pub headers: HashMap<String, String>,
    /// UTF-8 text payload. Empty for binary responses.
    pub body: String,
    pub duration_ms: u64,
    pub size: usize,
    pub truncated: bool,
    pub final_url: Option<String>,
    pub error: Option<String>,
    /// True when the payload is not UTF-8 text (images, PDFs, archives, files…).
    pub is_binary: bool,
    /// Lowercased MIME type without parameters, e.g. "image/png". Empty if absent.
    pub mime_type: String,
    /// Suggested download name derived from Content-Disposition or the URL path.
    pub file_name: String,
    /// Raw payload bytes as base64 for binary responses. Kept in memory only.
    pub binary_base64: String,
    /// UTF-8 lossy preview of the first 8 KB of a binary payload.
    pub text_preview: String,
}

/// Result of saving a response attachment through the native save dialog.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedFile {
    pub path: String,
    pub bytes: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryEntry {
    pub id: String,
    pub at: String,
    pub status: u16,
    pub duration_ms: u64,
    pub error: Option<String>,
    pub config: RequestConfig,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedRequest {
    pub id: String,
    pub name: String,
    pub config: RequestConfig,
    pub at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub requests: Vec<SavedRequest>,
    pub created_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LoadTestTarget {
    pub id: String,
    pub name: String,
    pub config: RequestConfig,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LoadTestConfig {
    pub targets: Vec<LoadTestTarget>,
    pub concurrency: usize,
    pub iterations_per_target: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LatencyStats {
    pub min_ms: u64,
    pub avg_ms: f64,
    pub p50_ms: u64,
    pub p95_ms: u64,
    pub p99_ms: u64,
    pub max_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LoadTestTargetReport {
    pub id: String,
    pub name: String,
    pub method: String,
    pub url: String,
    pub total: usize,
    pub success: usize,
    pub failed: usize,
    pub error_rate: f64,
    pub qps: f64,
    pub avg_size: f64,
    pub latency: LatencyStats,
    pub status_counts: HashMap<String, usize>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LoadTestReport {
    pub started_at: String,
    pub finished_at: String,
    pub elapsed_ms: u64,
    pub concurrency: usize,
    pub iterations_per_target: usize,
    pub total_requests: usize,
    pub total_success: usize,
    pub total_failed: usize,
    pub error_rate: f64,
    pub qps: f64,
    pub latency: LatencyStats,
    pub cancelled: bool,
    pub targets: Vec<LoadTestTargetReport>,
}

/// OpenAI-compatible Chat Completions configuration for AI report analysis.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AiConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub temperature: f64,
    pub max_tokens: u32,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            base_url: "https://api.openai.com/v1".into(),
            api_key: String::new(),
            model: "gpt-4o-mini".into(),
            temperature: 0.3,
            max_tokens: 2000,
        }
    }
}

impl AiConfig {
    /// Fill missing/invalid fields with sane defaults so older or partial
    /// config files remain usable.
    pub fn normalized(mut self) -> Self {
        let defaults = Self::default();
        if self.base_url.trim().is_empty() {
            self.base_url = defaults.base_url;
        }
        if self.model.trim().is_empty() {
            self.model = defaults.model;
        }
        if self.temperature.is_nan() || !(0.0..=2.0).contains(&self.temperature) {
            self.temperature = defaults.temperature;
        }
        if self.max_tokens == 0 || self.max_tokens > 16000 {
            self.max_tokens = defaults.max_tokens;
        }
        self
    }

    /// Resolve the Chat Completions endpoint from a base URL.
    pub fn endpoint(&self) -> Result<String, String> {
        let base = self.base_url.trim().trim_end_matches('/');
        if base.is_empty() {
            return Err("请填写 OpenAPI 服务地址".into());
        }
        let url = if base.ends_with("/chat/completions") {
            base.to_string()
        } else {
            format!("{}/chat/completions", base)
        };
        reqwest::Url::parse(&url).map_err(|e| format!("OpenAPI 服务地址无效：{}", e))?;
        Ok(url)
    }
}
