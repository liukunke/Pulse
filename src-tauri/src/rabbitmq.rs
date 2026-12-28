//! RabbitMQ (AMQP 0-9-1) debugging over `lapin`.
//!
//! Publish and BasicGet use short-lived connections; Consume runs a background
//! task and pushes incremental deliveries to the WebView via `mq-event`.
//! Message contents stay in the frontend tab state and are never persisted.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use futures_util::StreamExt;
use lapin::message::Delivery;
use lapin::options::{BasicConsumeOptions, BasicGetOptions, BasicPublishOptions};
use lapin::types::{AMQPValue, FieldTable, LongString, ShortString};
use lapin::{BasicProperties, Connection, ConnectionProperties, Error as AmqpError};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
use tokio::task::AbortHandle;

use crate::commands::{now_iso, uid};
use crate::models::{KeyValueRow, RequestConfig};

pub const MQ_EVENT: &str = "mq-event";
const MQ_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_MQ_BODY_BYTES: usize = 1_024 * 1_024;
const MAX_MQ_TEXT_BYTES: usize = 1_000_000;
const MAX_MQ_BINARY_BYTES: usize = 64_000;
const MAX_MQ_HEADERS: usize = 32;

struct ConsumerHandle {
    cancel: Arc<AtomicBool>,
    abort: AbortHandle,
}

/// Tracks active background AMQP consumers across all tabs.
#[derive(Clone, Default)]
pub struct MqHub {
    consumers: Arc<Mutex<HashMap<String, ConsumerHandle>>>,
}

struct MqSettings {
    url: String,
    operation: String,
    exchange: String,
    routing_key: String,
    queue: String,
    content_type: String,
    persistent: bool,
    priority: Option<u8>,
    expiration: String,
    correlation_id: String,
    reply_to: String,
    headers: Vec<KeyValueRow>,
    body: Vec<u8>,
}

impl MqSettings {
    fn from_config(config: &RequestConfig) -> Result<Self, String> {
        let url = normalize_amqp_url(&config.url)?;
        let mq = &config.mq;
        let operation = match mq.operation.as_str() {
            "publish" | "get" | "consume" => mq.operation.clone(),
            "" => "publish".into(),
            other => return Err(format!("不支持的 RabbitMQ 操作：{other}")),
        };
        if config.body.len() > MAX_MQ_BODY_BYTES {
            return Err(format!(
                "消息体超过 {} 上限（当前 {} 字节）",
                MAX_MQ_BODY_BYTES,
                config.body.len()
            ));
        }
        Ok(Self {
            url,
            operation,
            exchange: mq.exchange.clone(),
            routing_key: mq.routing_key.clone(),
            queue: mq.queue.clone(),
            content_type: mq.content_type.clone(),
            persistent: mq.persistent,
            priority: mq.priority,
            expiration: mq.expiration.clone(),
            correlation_id: mq.correlation_id.clone(),
            reply_to: mq.reply_to.clone(),
            headers: mq.headers.clone(),
            body: config.body.as_bytes().to_vec(),
        })
    }

    fn basic_properties(&self, message_id: &str) -> BasicProperties {
        let mut table = FieldTable::default();
        for row in self
            .headers
            .iter()
            .filter(|r| r.enabled && !r.key.is_empty())
            .take(MAX_MQ_HEADERS)
        {
            table.insert(
                short(&row.key),
                AMQPValue::LongString(LongString::from(row.value.clone())),
            );
        }
        let mut props = BasicProperties::default()
            .with_headers(table)
            .with_message_id(short(message_id));
        if !self.content_type.trim().is_empty() {
            props = props.with_content_type(short(self.content_type.trim()));
        }
        if self.persistent {
            props = props.with_delivery_mode(2);
        }
        if let Some(priority) = self.priority {
            props = props.with_priority(priority);
        }
        if !self.expiration.trim().is_empty() {
            props = props.with_expiration(short(self.expiration.trim()));
        }
        if !self.correlation_id.trim().is_empty() {
            props = props.with_correlation_id(short(self.correlation_id.trim()));
        }
        if !self.reply_to.trim().is_empty() {
            props = props.with_reply_to(short(self.reply_to.trim()));
        }
        props
    }
}

fn short(s: &str) -> ShortString {
    ShortString::truncated(s)
}

/// Accept amqp(s)://, rewrite rabbitmq:// and add amqp:// for bare host:port.
pub(crate) fn normalize_amqp_url(raw: &str) -> Result<String, String> {
    let mut url = raw.trim().to_string();
    if url.is_empty() {
        return Err("请输入 RabbitMQ 连接地址，例如 amqp://guest:guest@127.0.0.1:5672".into());
    }
    if !url.contains("://") {
        url = format!("amqp://{url}");
    } else if let Some(rest) = url.strip_prefix("rabbitmq://") {
        url = format!("amqp://{rest}");
    } else if let Some(rest) = url.strip_prefix("RABBITMQ://") {
        url = format!("amqp://{rest}");
    }
    let scheme = url.split_once("://").map(|(s, _)| s.to_ascii_lowercase());
    match scheme.as_deref() {
        Some("amqp") | Some("amqps") => Ok(url),
        _ => Err("RabbitMQ 仅支持 amqp:// 或 amqps:// 地址".into()),
    }
}

fn friendly_amqp_error(err: &AmqpError) -> String {
    let text = format!("{err}");
    let lower = text.to_lowercase();
    let hint = if lower.contains("connection refused") || lower.contains("os error 10061") {
        "连接被拒绝，请确认 RabbitMQ 服务已启动且地址/端口正确"
    } else if lower.contains("access refused") || lower.contains("403") {
        "认证或 virtual host 权限被拒绝，请检查用户名、密码与 vhost"
    } else if lower.contains("timed out") || lower.contains("timeout") {
        "连接超时，请检查网络或防火墙"
    } else if lower.contains("not found") || lower.contains("404") {
        "目标队列或交换机不存在，请先在 RabbitMQ 中创建"
    } else {
        "AMQP 操作失败"
    };
    format!("{hint}（{text}）")
}

async fn connect_amqp(url: &str) -> Result<Connection, String> {
    tokio::time::timeout(
        MQ_CONNECT_TIMEOUT,
        Connection::connect(url, ConnectionProperties::default()),
    )
    .await
    .map_err(|_| format!("连接 RabbitMQ 超时（{} 秒）", MQ_CONNECT_TIMEOUT.as_secs()))?
    .map_err(|e| friendly_amqp_error(&e))
}

fn emit(app: &AppHandle, payload: Value) {
    let _ = app.emit(MQ_EVENT, payload);
}

fn emit_open(
    app: &AppHandle,
    session_id: &str,
    settings: &MqSettings,
) {
    emit(
        app,
        json!({
            "sessionId": session_id,
            "kind": "open",
            "url": settings.url,
            "operation": settings.operation,
            "exchange": settings.exchange,
            "routingKey": settings.routing_key,
            "queue": settings.queue,
            "at": now_iso(),
        }),
    );
}

fn emit_closed(
    app: &AppHandle,
    session_id: &str,
    reason: &str,
    error: Option<String>,
    elapsed_ms: u64,
    bytes: usize,
) {
    emit(
        app,
        json!({
            "sessionId": session_id,
            "kind": "closed",
            "reason": reason,
            "error": error,
            "elapsedMs": elapsed_ms,
            "bytes": bytes,
            "at": now_iso(),
        }),
    );
}

fn amqp_value_to_string(value: &AMQPValue) -> String {
    match value {
        AMQPValue::Boolean(v) => v.to_string(),
        AMQPValue::ShortShortInt(v) => v.to_string(),
        AMQPValue::ShortShortUInt(v) => v.to_string(),
        AMQPValue::ShortInt(v) => v.to_string(),
        AMQPValue::ShortUInt(v) => v.to_string(),
        AMQPValue::LongInt(v) => v.to_string(),
        AMQPValue::LongUInt(v) => v.to_string(),
        AMQPValue::LongLongInt(v) => v.to_string(),
        AMQPValue::Float(v) => v.to_string(),
        AMQPValue::Double(v) => v.to_string(),
        AMQPValue::ShortString(v) => v.as_str().to_string(),
        AMQPValue::LongString(v) => v.to_string(),
        AMQPValue::Timestamp(v) => v.to_string(),
        AMQPValue::FieldArray(v) => format!("{v:?}"),
        AMQPValue::FieldTable(v) => format!("{v:?}"),
        AMQPValue::ByteArray(v) => BASE64.encode(v.as_slice()),
        AMQPValue::DecimalValue(v) => format!("{}.{}", v.value as i32, v.scale),
        AMQPValue::Void => String::new(),
    }
}

fn encode_payload(bytes: &[u8]) -> (String, bool) {
    if let Ok(text) = std::str::from_utf8(bytes) {
        if !text.contains('\0') && bytes.len() <= MAX_MQ_TEXT_BYTES {
            return (text.to_string(), false);
        }
    }
    let cut = bytes.len().min(MAX_MQ_BINARY_BYTES);
    (BASE64.encode(&bytes[..cut]), true)
}

fn short_str_opt(v: &Option<ShortString>) -> &str {
    v.as_ref().map(|s| s.as_str()).unwrap_or("")
}

fn delivery_json(delivery: &Delivery, queue: &str, seq: usize) -> Value {
    let props = &delivery.properties;
    let mut headers = HashMap::new();
    if let Some(table) = props.headers() {
        for (k, v) in table.inner() {
            headers.insert(k.as_str().to_string(), amqp_value_to_string(v));
        }
    }
    let (body, is_binary) = encode_payload(&delivery.data);
    json!({
        "seq": seq,
        "queue": queue,
        "exchange": delivery.exchange.as_str(),
        "routingKey": delivery.routing_key.as_str(),
        "deliveryTag": delivery.delivery_tag,
        "contentType": short_str_opt(props.content_type()),
        "persistent": props.delivery_mode().unwrap_or(0) == 2,
        "priority": props.priority().map(|p| p as u32),
        "expiration": short_str_opt(props.expiration()),
        "correlationId": short_str_opt(props.correlation_id()),
        "replyTo": short_str_opt(props.reply_to()),
        "messageId": short_str_opt(props.message_id()),
        "headers": headers,
        "body": body,
        "isBinary": is_binary,
        "size": delivery.data.len(),
        "at": now_iso(),
    })
}

/// Publish one message to an exchange / routing key on a short-lived connection.
#[tauri::command]
pub async fn mq_publish(
    app: AppHandle,
    session_id: String,
    config: RequestConfig,
) -> Result<(), String> {
    let settings = match MqSettings::from_config(&config) {
        Ok(s) => s,
        Err(e) => {
            emit_closed(&app, &session_id, "error", Some(e), 0, 0);
            return Ok(());
        }
    };
    let started = Instant::now();
    emit_open(&app, &session_id, &settings);
    let result: Result<(String, usize), String> = async {
        let conn = connect_amqp(&settings.url).await?;
        let channel = conn
            .create_channel()
            .await
            .map_err(|e| friendly_amqp_error(&e))?;
        let message_id = uid();
        let props = settings.basic_properties(&message_id);
        channel
            .basic_publish(
                short(&settings.exchange),
                short(&settings.routing_key),
                BasicPublishOptions::default(),
                &settings.body,
                props,
            )
            .await
            .map_err(|e| friendly_amqp_error(&e))?;
        let _ = conn.close(200, short("bye")).await;
        Ok((message_id, settings.body.len()))
    }
    .await;
    let elapsed = started.elapsed().as_millis() as u64;
    match result {
        Ok((message_id, bytes)) => {
            emit(
                &app,
                json!({
                    "sessionId": session_id,
                    "kind": "published",
                    "exchange": settings.exchange,
                    "routingKey": settings.routing_key,
                    "bytes": bytes,
                    "messageId": message_id,
                    "elapsedMs": elapsed,
                    "at": now_iso(),
                }),
            );
            emit_closed(&app, &session_id, "completed", None, elapsed, bytes);
        }
        Err(e) => emit_closed(&app, &session_id, "error", Some(e), elapsed, 0),
    }
    Ok(())
}

/// BasicGet one message from a queue on a short-lived connection.
#[tauri::command]
pub async fn mq_get(
    app: AppHandle,
    session_id: String,
    config: RequestConfig,
) -> Result<(), String> {
    let settings = match MqSettings::from_config(&config) {
        Ok(s) => s,
        Err(e) => {
            emit_closed(&app, &session_id, "error", Some(e), 0, 0);
            return Ok(());
        }
    };
    let started = Instant::now();
    emit_open(&app, &session_id, &settings);
    let result: Result<Option<Value>, String> = async {
        if settings.queue.trim().is_empty() {
            return Err("获取消息前请填写队列名".into());
        }
        let conn = connect_amqp(&settings.url).await?;
        let channel = conn
            .create_channel()
            .await
            .map_err(|e| friendly_amqp_error(&e))?;
        let got = channel
            .basic_get(short(&settings.queue.trim()), BasicGetOptions { no_ack: true })
            .await
            .map_err(|e| friendly_amqp_error(&e))?;
        let _ = conn.close(200, short("bye")).await;
        Ok(got.map(|m| delivery_json(&m.delivery, settings.queue.trim(), 1)))
    }
    .await;
    let elapsed = started.elapsed().as_millis() as u64;
    match result {
        Ok(Some(delivery)) => {
            let bytes = delivery["size"].as_u64().unwrap_or(0) as usize;
            emit(
                &app,
                json!({
                    "sessionId": session_id,
                    "kind": "message",
                    "delivery": delivery,
                    "bytes": bytes,
                    "at": now_iso(),
                }),
            );
            emit_closed(&app, &session_id, "completed", None, elapsed, bytes);
        }
        Ok(None) => {
            emit(
                &app,
                json!({
                    "sessionId": session_id,
                    "kind": "empty",
                    "queue": settings.queue,
                    "at": now_iso(),
                }),
            );
            emit_closed(&app, &session_id, "completed", None, elapsed, 0);
        }
        Err(e) => emit_closed(&app, &session_id, "error", Some(e), elapsed, 0),
    }
    Ok(())
}

/// Start a background consumer; deliveries are emitted as `mq-event` messages.
#[tauri::command]
pub async fn mq_start_consume(
    app: AppHandle,
    hub: State<'_, MqHub>,
    session_id: String,
    config: RequestConfig,
) -> Result<(), String> {
    let settings = match MqSettings::from_config(&config) {
        Ok(s) => s,
        Err(e) => {
            emit_closed(&app, &session_id, "error", Some(e), 0, 0);
            return Ok(());
        }
    };
    let started = Instant::now();
    emit_open(&app, &session_id, &settings);
    let result: Result<lapin::Consumer, String> = async {
        if settings.queue.trim().is_empty() {
            return Err("订阅消息前请填写队列名".into());
        }
        let conn = connect_amqp(&settings.url).await?;
        let channel = conn
            .create_channel()
            .await
            .map_err(|e| friendly_amqp_error(&e))?;
        channel
            .basic_consume(
                short(settings.queue.trim()),
                ShortString::default(),
                BasicConsumeOptions {
                    no_ack: true,
                    ..Default::default()
                },
                FieldTable::default(),
            )
            .await
            .map_err(|e| friendly_amqp_error(&e))
    }
    .await;
    let consumer = match result {
        Ok(c) => c,
        Err(e) => {
            emit_closed(&app, &session_id, "error", Some(e), started.elapsed().as_millis() as u64, 0);
            return Ok(());
        }
    };

    let cancel = Arc::new(AtomicBool::new(false));
    let task_cancel = cancel.clone();
    let app_emit = app.clone();
    let hub_map = hub.consumers.clone();
    let sid_task = session_id.clone();
    let sid_emit = session_id.clone();
    let queue_task = settings.queue.trim().to_string();
    let abort = tokio::spawn(async move {
        let mut stream = Box::pin(consumer);
        let mut seq = 0usize;
        let mut bytes = 0usize;
        let reason: &str;
        let mut error: Option<String> = None;
        loop {
            if task_cancel.load(Ordering::Relaxed) {
                reason = "cancelled";
                break;
            }
            match tokio::time::timeout(Duration::from_millis(400), stream.next()).await {
                Ok(Some(Ok(delivery))) => {
                    seq += 1;
                    let size = delivery.data.len();
                    let payload = delivery_json(&delivery, &queue_task, seq);
                    bytes += size;
                    emit(
                        &app_emit,
                        json!({
                            "sessionId": sid_emit,
                            "kind": "message",
                            "delivery": payload,
                            "bytes": size,
                            "at": now_iso(),
                        }),
                    );
                }
                Ok(Some(Err(e))) => {
                    reason = "error";
                    error = Some(friendly_amqp_error(&e));
                    break;
                }
                Ok(None) => {
                    reason = "remote";
                    break;
                }
                Err(_) => continue,
            }
        }
        emit_closed(
            &app_emit,
            &sid_emit,
            reason,
            error,
            started.elapsed().as_millis() as u64,
            bytes,
        );
        if let Ok(mut map) = hub_map.lock() {
            if matches!(map.get(&sid_task), Some(h) if Arc::ptr_eq(&h.cancel, &task_cancel)) {
                map.remove(&sid_task);
            }
        }
    });

    if let Ok(mut map) = hub.consumers.lock() {
        map.insert(
            session_id,
            ConsumerHandle {
                cancel,
                abort: abort.abort_handle(),
            },
        );
    }
    Ok(())
}

/// Cancel an active background consumer.
#[tauri::command]
pub async fn mq_stop_consume(
    app: AppHandle,
    hub: State<'_, MqHub>,
    session_id: String,
) -> Result<bool, String> {
    let handle = hub
        .consumers
        .lock()
        .map_err(|_| "消费者状态锁不可用".to_string())?
        .remove(&session_id);
    if let Some(handle) = handle {
        handle.cancel.store(true, Ordering::SeqCst);
        handle.abort.abort();
        emit_closed(&app, &session_id, "cancelled", None, 0, 0);
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::MqConfig;

    #[test]
    fn normalize_amqp_url_rewrites_schemes_and_rejects_http() {
        assert_eq!(
            normalize_amqp_url("127.0.0.1:5672").unwrap(),
            "amqp://127.0.0.1:5672"
        );
        assert_eq!(
            normalize_amqp_url("rabbitmq://user:pass@localhost/%2f").unwrap(),
            "amqp://user:pass@localhost/%2f"
        );
        assert_eq!(
            normalize_amqp_url("amqps://broker.example.com").unwrap(),
            "amqps://broker.example.com"
        );
        assert_eq!(normalize_amqp_url("  amqp://host  ").unwrap(), "amqp://host");
        assert!(normalize_amqp_url("").is_err());
        assert!(normalize_amqp_url("http://localhost:15672").is_err());
    }

    #[test]
    fn settings_validate_operation_and_body_size() {
        let mut config = RequestConfig {
            url: "amqp://guest:guest@127.0.0.1:5672".into(),
            ..Default::default()
        };
        let s = MqSettings::from_config(&config).unwrap();
        assert_eq!(s.operation, "publish");
        assert_eq!(s.url, "amqp://guest:guest@127.0.0.1:5672");

        config.mq = MqConfig {
            operation: "consume".into(),
            queue: "orders".into(),
            ..Default::default()
        };
        config.body = "x".repeat(MAX_MQ_BODY_BYTES + 1);
        assert!(MqSettings::from_config(&config).is_err());
        config.body = "hello".into();
        assert_eq!(MqSettings::from_config(&config).unwrap().operation, "consume");
    }

    #[test]
    fn basic_properties_applies_all_fields() {
        let settings = MqSettings {
            url: "amqp://localhost".into(),
            operation: "publish".into(),
            exchange: "ex".into(),
            routing_key: "rk".into(),
            queue: "q".into(),
            content_type: "application/json".into(),
            persistent: true,
            priority: Some(5),
            expiration: "60000".into(),
            correlation_id: "cid-1".into(),
            reply_to: "reply.q".into(),
            headers: vec![KeyValueRow {
                id: "1".into(),
                key: "trace".into(),
                value: "abc".into(),
                enabled: true,
            }],
            body: b"{}".to_vec(),
        };
        let props = settings.basic_properties("msg-1");
        assert_eq!(props.content_type().as_ref().unwrap().as_str(), "application/json");
        assert_eq!(props.delivery_mode().unwrap_or(0), 2);
        assert_eq!(props.priority().unwrap_or(0), 5);
        assert_eq!(props.expiration().as_ref().unwrap().as_str(), "60000");
        assert_eq!(props.correlation_id().as_ref().unwrap().as_str(), "cid-1");
        assert_eq!(props.reply_to().as_ref().unwrap().as_str(), "reply.q");
        assert_eq!(props.message_id().as_ref().unwrap().as_str(), "msg-1");
        assert_eq!(
            props.headers().as_ref().unwrap().inner().get(&short("trace")),
            Some(&AMQPValue::LongString(LongString::from("abc".to_string())))
        );
    }

    #[test]
    fn encode_payload_separates_text_and_binary() {
        let (text, binary) = encode_payload(b"{\"ok\":true}");
        assert_eq!(text, "{\"ok\":true}");
        assert!(!binary);

        let (base64, binary) = encode_payload(&[0, 159, 146, 150]);
        assert_eq!(base64, BASE64.encode([0, 159, 146, 150]));
        assert!(binary);

        let big = vec![0xFF; MAX_MQ_BINARY_BYTES + 100];
        let (cut, binary) = encode_payload(&big);
        assert!(binary);
        assert_eq!(cut.len(), BASE64.encode(vec![0xFF; MAX_MQ_BINARY_BYTES]).len());

        let huge_text = vec![b'a'; MAX_MQ_TEXT_BYTES + 1];
        let (_, binary) = encode_payload(&huge_text);
        assert!(binary);
    }

    #[test]
    fn delivery_json_matches_frontend_contract() {
        let mut delivery = Delivery::mock(
            7,
            "orders".into(),
            "order.created".into(),
            false,
            b"{\"id\":1}".to_vec(),
        );
        delivery.properties = BasicProperties::default()
            .with_content_type(short("application/json"))
            .with_delivery_mode(2)
            .with_correlation_id(short("corr-9"));
        let json = delivery_json(&delivery, "orders.q", 3);
        assert_eq!(json["seq"], 3);
        assert_eq!(json["queue"], "orders.q");
        assert_eq!(json["exchange"], "orders");
        assert_eq!(json["routingKey"], "order.created");
        assert_eq!(json["deliveryTag"], 7);
        assert_eq!(json["contentType"], "application/json");
        assert_eq!(json["persistent"], true);
        assert_eq!(json["correlationId"], "corr-9");
        assert_eq!(json["body"], "{\"id\":1}");
        assert_eq!(json["isBinary"], false);
        assert_eq!(json["size"], 8);
        assert!(json["at"].is_string());
    }

    #[test]
    fn amqp_value_to_string_handles_common_types() {
        assert_eq!(amqp_value_to_string(&AMQPValue::Boolean(true)), "true");
        assert_eq!(amqp_value_to_string(&AMQPValue::LongInt(-5)), "-5");
        assert_eq!(
            amqp_value_to_string(&AMQPValue::LongString(LongString::from("hi".to_string()))),
            "hi"
        );
        assert_eq!(
            amqp_value_to_string(&AMQPValue::ByteArray(vec![1, 2, 3].into())),
            BASE64.encode([1, 2, 3])
        );
    }
}
