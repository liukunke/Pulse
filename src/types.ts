export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export type BodyMode = 'none' | 'json' | 'text' | 'form' | 'form-data'

/** Request protocol: plain HTTP, Server-Sent Events, WebSocket or RabbitMQ (AMQP 0-9-1). */
export type StreamMode = 'http' | 'sse' | 'ws' | 'amqp'

/** One field of a multipart/form-data upload. Binary content is held in memory
 *  for the current request only and stripped before saving to disk. */
export interface MultipartField {
  id: string
  key: string
  fieldType: 'text' | 'file'
  value: string
  fileName: string
  fileMime: string
  fileSize: number
  fileBase64: string
  enabled: boolean
}

export const MAX_UPLOAD_FILE_BYTES = 20 * 1024 * 1024
export const MAX_UPLOAD_TOTAL_BYTES = 32 * 1024 * 1024

export const newMultipartField = (
  fieldType: 'text' | 'file' = 'text',
  overrides: Partial<MultipartField> = {}
): MultipartField => ({
  id: uid(),
  key: '',
  fieldType,
  value: '',
  fileName: '',
  fileMime: '',
  fileSize: 0,
  fileBase64: '',
  enabled: true,
  ...overrides,
})

export interface KeyValueRow {
  id: string
  key: string
  value: string
  enabled: boolean
}

/** Authorization configuration. Values are sent to the main process, which
 *  builds the actual Authorization header (so secrets never touch the DOM
 *  rendering path beyond what the user typed). */
export type AuthType = 'none' | 'apikey' | 'basic' | 'bearer' | 'jwt' | 'oauth2'

export interface AuthConfig {
  type: AuthType
  apiKeyName: string
  apiKeyValue: string
  apiKeyIn: 'header' | 'query'
  username: string
  password: string
  token: string
}

export interface RequestConfig {
  method: HttpMethod
  url: string
  params: KeyValueRow[]
  headers: KeyValueRow[]
  bodyMode: BodyMode
  body: string
  /** Key/value rows for `application/x-www-form-urlencoded` bodies. */
  urlEncodedFields: KeyValueRow[]
  formData: MultipartField[]
  auth: AuthConfig
  /** Defaults to 'http'; 'sse' streams events, 'ws' keeps a WebSocket open, 'amqp' uses RabbitMQ. */
  streamMode: StreamMode
  /** RabbitMQ publish / get / consume settings; URL holds the amqp:// connection string. */
  mq: MqConfig
}

export type MqOperation = 'publish' | 'get' | 'consume'

export interface MqConfig {
  operation: MqOperation
  exchange: string
  routingKey: string
  queue: string
  contentType: string
  persistent: boolean
  priority: number | null
  expiration: string
  correlationId: string
  replyTo: string
  headers: KeyValueRow[]
  body: string
  autoAck: boolean
}

export const defaultMqConfig = (): MqConfig => ({
  operation: 'publish',
  exchange: '',
  routingKey: '',
  queue: '',
  contentType: 'application/json',
  persistent: false,
  priority: null,
  expiration: '',
  correlationId: '',
  replyTo: '',
  headers: [],
  body: '',
  autoAck: true,
})

export interface ResponseData {
  ok: boolean
  status: number
  statusText: string
  headers: Record<string, string>
  /** UTF-8 text payload；附件响应（isBinary 为 true）时为空字符串 */
  body: string
  durationMs: number
  size: number
  truncated: boolean
  finalUrl: string | null
  error: string | null
  /** 响应体不是 UTF-8 文本（图片、PDF、压缩包等附件）时为 true */
  isBinary: boolean
  /** 服务器声明的 MIME 类型（已去掉参数并转小写），如 image/png */
  mimeType: string
  /** 建议的保存文件名（来自 Content-Disposition 或 URL 路径） */
  fileName: string
  /** 二进制响应体的 base64，仅保留在当前标签页内存中，不写入历史 */
  binaryBase64: string
  /** 二进制前 8 KB 的有损 UTF-8 文本预览 */
  textPreview: string
}

/** 通过系统保存对话框另存响应附件的返回结果 */
export interface SavedFile {
  path: string
  bytes: number
}

export interface HistoryEntry {
  id: string
  at: string
  status: number
  durationMs: number
  error?: string
  config: RequestConfig
}

/** A saved request inside a collection/group. */
export interface SavedRequest {
  id: string
  name: string
  config: RequestConfig
  at: string
}

export interface Collection {
  id: string
  name: string
  requests: SavedRequest[]
  createdAt: string
}

export type RequestSubTab = 'params' | 'headers' | 'body' | 'auth'

/** One item shown in the SSE event log (either a dispatched event or a comment line). */
export interface SseEventItem {
  kind: 'message' | 'comment'
  id: string | null
  event: string
  data: string
  retry: number | null
  raw: string
  at: string
}

/** One entry in the WebSocket message log. */
export interface WsMessageItem {
  seq: number
  direction: 'sent' | 'received' | 'system'
  dataType: 'text' | 'binary' | 'ping' | 'pong' | 'system'
  text: string
  bytes: number
  truncated: boolean
  at: string
}

export type StreamCloseReason = 'completed' | 'cancelled' | 'remote' | 'http' | 'error'

/** Live state of an SSE stream or WebSocket connection bound to one request tab. */
export interface StreamSession {
  id: string
  mode: 'sse' | 'ws'
  status: 'connecting' | 'open' | 'closed'
  closeReason: StreamCloseReason | null
  httpStatus: number | null
  statusText: string
  headers: Record<string, string>
  url: string
  startedAt: number
  elapsedMs: number | null
  error: string | null
  preview: string | null
  events: SseEventItem[]
  droppedEvents: number
  messages: WsMessageItem[]
  droppedMessages: number
  seq: number
  bytes: number
  closeCode: number | null
  closeReasonText: string | null
}

/** Payloads emitted by the Rust backend on the `stream-event` channel. */
export interface SseOpenPayload {
  streamId: string
  protocol: 'sse'
  kind: 'open'
  status: number
  statusText: string
  headers: Record<string, string>
  url: string
  at: string
}
export interface SseEventPayload {
  streamId: string
  protocol: 'sse'
  kind: 'event'
  event: {
    kind: 'message'
    id: string | null
    event: string
    data: string
    retry: number | null
    raw: string
    at: string
  }
  at: string
}
export interface SseCommentPayload {
  streamId: string
  protocol: 'sse'
  kind: 'comment'
  text: string
  raw: string
  at: string
}
export interface SseClosedPayload {
  streamId: string
  protocol: 'sse'
  kind: 'closed'
  reason: StreamCloseReason
  status: number
  statusText: string
  elapsedMs: number
  eventCount: number
  bytes: number
  error: string | null
  preview: string | null
}
export interface WsOpenPayload {
  streamId: string
  protocol: 'ws'
  kind: 'open'
  status: number
  statusText: string
  headers: Record<string, string>
  url: string
  at: string
}
export interface WsMessagePayload {
  streamId: string
  protocol: 'ws'
  kind: 'message'
  direction: 'sent' | 'received'
  dataType: 'text' | 'binary' | 'ping' | 'pong'
  text: string
  bytes: number
  truncated: boolean
  at: string
}
export interface WsClosedPayload {
  streamId: string
  protocol: 'ws'
  kind: 'closed'
  reason: StreamCloseReason
  code: number | null
  reasonText: string | null
  error: string | null
  elapsedMs: number
  sentCount: number
  receivedCount: number
  bytes: number
}
export type StreamEventPayload =
  | SseOpenPayload
  | SseEventPayload
  | SseCommentPayload
  | SseClosedPayload
  | WsOpenPayload
  | WsMessagePayload
  | WsClosedPayload

/** One AMQP delivery received from a queue (consume / get). */
export interface MqDelivery {
  seq: number
  queue: string
  exchange: string
  routingKey: string
  deliveryTag: number
  contentType: string
  persistent: boolean
  priority: number | null
  expiration: string
  correlationId: string
  replyTo: string
  messageId: string
  headers: Record<string, string>
  body: string
  isBinary: boolean
  size: number
  at: string
}

export type MqCloseReason = 'completed' | 'cancelled' | 'remote' | 'error'

/** State of the RabbitMQ publish / get / consume action in one request tab. */
export interface MqSession {
  id: string
  operation: MqOperation
  status: 'connecting' | 'open' | 'closed'
  closeReason: MqCloseReason | null
  url: string
  exchange: string
  routingKey: string
  queue: string
  startedAt: number
  elapsedMs: number | null
  error: string | null
  summary: string | null
  deliveries: MqDelivery[]
  droppedMessages: number
  seq: number
  bytes: number
}

/** Payloads emitted by the Rust backend on the `mq-event` channel. */
export interface MqOpenPayload {
  sessionId: string
  kind: 'open'
  url: string
  operation: MqOperation
  exchange: string
  routingKey: string
  queue: string
  at: string
}
export interface MqPublishedPayload {
  sessionId: string
  kind: 'published'
  exchange: string
  routingKey: string
  bytes: number
  messageId: string
  elapsedMs: number
  at: string
}
export interface MqEmptyPayload {
  sessionId: string
  kind: 'empty'
  queue: string
  at: string
}
export interface MqMessagePayload {
  sessionId: string
  kind: 'message'
  delivery: MqDelivery
  bytes: number
  at: string
}
export interface MqClosedPayload {
  sessionId: string
  kind: 'closed'
  reason: MqCloseReason
  error: string | null
  elapsedMs: number
  bytes: number
  at: string
}
export type MqEventPayload =
  | MqOpenPayload
  | MqPublishedPayload
  | MqEmptyPayload
  | MqMessagePayload
  | MqClosedPayload

/** An open request tab. Each tab keeps its own request/response so switching
 *  tabs is like switching cards in Postman. */
export interface RequestTabState {
  id: string
  name: string
  config: RequestConfig
  response: ResponseData | null
  sending: boolean
  subTab: RequestSubTab
  savedId: string | null
  dirty: boolean
  /** Active or last SSE/WebSocket session for this tab (null in plain HTTP mode). */
  stream: StreamSession | null
  /** Active or last RabbitMQ session for this tab (null in non-AMQP modes). */
  mq: MqSession | null
}

export const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export const newRow = (overrides: Partial<KeyValueRow> = {}): KeyValueRow => ({
  id: uid(),
  key: '',
  value: '',
  enabled: true,
  ...overrides,
})

export const emptyAuth = (): AuthConfig => ({
  type: 'none',
  apiKeyName: 'X-API-Key',
  apiKeyValue: '',
  apiKeyIn: 'header',
  username: '',
  password: '',
  token: '',
})

export const newTab = (overrides: Partial<RequestTabState> = {}): RequestTabState => ({
  id: uid(),
  name: 'Untitled Request',
  config: initialRequest(),
  response: null,
  sending: false,
  subTab: 'params',
  savedId: null,
  dirty: false,
  stream: null,
  mq: null,
  ...overrides,
})

export const initialRequest = (): RequestConfig => ({
  method: 'GET',
  url: '',
  params: [],
  headers: [],
  bodyMode: 'none',
  body: '',
  urlEncodedFields: [],
  formData: [],
  auth: emptyAuth(),
  streamMode: 'http',
  mq: defaultMqConfig(),
})

/** Convert a legacy raw `application/x-www-form-urlencoded` body into editable rows. */
const parseUrlEncodedBody = (raw: string): KeyValueRow[] => {
  const rows: KeyValueRow[] = []
  new URLSearchParams(raw).forEach((value, key) => {
    rows.push({ id: uid(), key, value, enabled: true })
  })
  return rows
}

export const createCollection = (name: string): Collection => ({
  id: uid(),
  name,
  requests: [],
  createdAt: new Date().toISOString(),
})

/** Remove file binary payloads before persisting collections locally. */
export const stripAttachmentData = (config: RequestConfig): RequestConfig => ({
  ...config,
  formData: (config.formData || []).map((f) => ({ ...f, fileBase64: '' })),
})

/** Fill in fields missing from older history/collection files so legacy
 *  records can always be opened safely. */
export const normalizeConfig = (raw?: Partial<RequestConfig> | null): RequestConfig => ({
  method: raw?.method || 'GET',
  url: raw?.url || '',
  params: Array.isArray(raw?.params) ? raw.params : [],
  headers: Array.isArray(raw?.headers) ? raw.headers : [],
  bodyMode: raw?.bodyMode || 'none',
  body: raw?.bodyMode === 'form' && !Array.isArray(raw?.urlEncodedFields) ? '' : raw?.body || '',
  urlEncodedFields: Array.isArray(raw?.urlEncodedFields)
    ? raw.urlEncodedFields.map((r) => newRow(r))
    : raw?.bodyMode === 'form'
      ? parseUrlEncodedBody(raw?.body || '')
      : [],
  formData: (Array.isArray(raw?.formData) ? raw.formData : []).map((f) => ({
    ...newMultipartField(f.fieldType === 'file' ? 'file' : 'text', f),
    fieldType: f.fieldType === 'file' ? 'file' : 'text',
  })),
  auth: { ...emptyAuth(), ...(raw?.auth || {}) },
  streamMode:
    raw?.streamMode === 'sse' || raw?.streamMode === 'ws' || raw?.streamMode === 'amqp'
      ? raw.streamMode
      : 'http',
  mq: { ...defaultMqConfig(), ...(raw?.mq || {}) },
})

export interface LoadTestTarget {
  id: string
  name: string
  config: RequestConfig
}

export interface LoadTestConfig {
  targets: LoadTestTarget[]
  concurrency: number
  iterationsPerTarget: number
}

export interface LatencyStats {
  minMs: number
  avgMs: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  maxMs: number
}

export interface LoadTestTargetReport {
  id: string
  name: string
  method: string
  url: string
  total: number
  success: number
  failed: number
  errorRate: number
  qps: number
  avgSize: number
  latency: LatencyStats
  statusCounts: Record<string, number>
  errors: string[]
}

export interface LoadTestReport {
  startedAt: string
  finishedAt: string
  elapsedMs: number
  concurrency: number
  iterationsPerTarget: number
  totalRequests: number
  totalSuccess: number
  totalFailed: number
  errorRate: number
  qps: number
  latency: LatencyStats
  cancelled: boolean
  targets: LoadTestTargetReport[]
}

/** OpenAI-compatible Chat Completions configuration. Stored locally. */
export interface AiConfig {
  baseUrl: string
  apiKey: string
  model: string
  temperature: number
  maxTokens: number
}

export const defaultAiConfig = (): AiConfig => ({
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  temperature: 0.3,
  maxTokens: 2000,
})

export const errorResponse = (message: string): ResponseData => ({
  ok: false,
  status: 0,
  statusText: 'Bridge Error',
  headers: {},
  body: '',
  durationMs: 0,
  size: 0,
  truncated: false,
  finalUrl: null,
  error: message,
  isBinary: false,
  mimeType: '',
  fileName: '',
  binaryBase64: '',
  textPreview: '',
})
