import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { UpdateConfig, UpdateInfo, UpdateProgress } from './update'
import type {
  AiConfig,
  Collection,
  HistoryEntry,
  LoadTestConfig,
  LoadTestReport,
  RequestConfig,
  ResponseData,
  SavedFile,
  StreamEventPayload,
  MqEventPayload,
} from '../types'

/** Shared backend event channel used by SSE and WebSocket sessions. */
export const STREAM_EVENT_NAME = 'stream-event'
/** Backend event channel used by RabbitMQ (AMQP 0-9-1) sessions. */
export const MQ_EVENT_NAME = 'mq-event'

/** Thin typed IPC bridge to the Rust backend. */
export const bridge = {
  sendRequest: (config: RequestConfig) => invoke<ResponseData>('send_request', { config }),
  /** Open the native save dialog and write the binary payload; null if cancelled. */
  saveResponseFile: (binaryBase64: string, fileName: string, mimeType: string) =>
    invoke<SavedFile | null>('save_response_file', { binaryBase64, fileName, mimeType }),
  listHistory: () => invoke<HistoryEntry[]>('list_history'),
  clearHistory: () => invoke<boolean>('clear_history'),
  listCollections: () => invoke<Collection[]>('list_collections'),
  saveCollections: (collections: Collection[]) =>
    invoke<boolean>('save_collections', { collections }),
  runLoadTest: (config: LoadTestConfig) => invoke<LoadTestReport>('run_load_test', { config }),
  cancelLoadTest: () => invoke<void>('cancel_load_test'),
  getAiConfig: () => invoke<AiConfig>('get_ai_config'),
  saveAiConfig: (config: AiConfig) => invoke<boolean>('save_ai_config', { config }),
  testAiConfig: (config: AiConfig) => invoke<string>('test_ai_config', { config }),
  generateAiReport: (config: AiConfig, report: LoadTestReport) =>
    invoke<string>('generate_ai_report', { config, report }),
  getVersion: () => invoke<string>('app_version'),
  /** Start streaming an SSE response as a background task on the Rust side. */
  startSse: (streamId: string, config: RequestConfig) =>
    invoke<void>('start_sse', { streamId, config }),
  stopStream: (streamId: string) => invoke<boolean>('stop_stream', { streamId }),
  wsConnect: (streamId: string, config: RequestConfig) =>
    invoke<void>('ws_connect', { streamId, config }),
  wsSend: (streamId: string, text: string) => invoke<boolean>('ws_send', { streamId, text }),
  wsClose: (streamId: string) => invoke<boolean>('ws_close', { streamId }),
  /** Publish one message to an exchange/routing key (short-lived AMQP connection). */
  mqPublish: (sessionId: string, config: RequestConfig) =>
    invoke<void>('mq_publish', { sessionId, config }),
  /** BasicGet one message from a queue (short-lived AMQP connection). */
  mqGet: (sessionId: string, config: RequestConfig) =>
    invoke<void>('mq_get', { sessionId, config }),
  /** Start a background consumer that emits `mq-event` messages. */
  mqStartConsume: (sessionId: string, config: RequestConfig) =>
    invoke<void>('mq_start_consume', { sessionId, config }),
  mqStopConsume: (sessionId: string) => invoke<boolean>('mq_stop_consume', { sessionId }),
  /** Check the configured GitHub Releases or custom manifest for a newer version. */
  checkUpdate: () => invoke<UpdateInfo | null>('check_update'),
  /** Download (with signature verification) and install the announced update. */
  installUpdate: () => invoke<boolean>('install_update'),
  getUpdateSettings: () => invoke<UpdateConfig>('get_update_settings'),
  saveUpdateSettings: (config: UpdateConfig) => invoke<boolean>('save_update_settings', { config }),
}

/** Subscribe to incremental SSE/WS events emitted by the Rust backend. */
export function listenStreamEvents(
  handler: (payload: StreamEventPayload) => void
): Promise<() => void> {
  return listen<StreamEventPayload>(STREAM_EVENT_NAME, (event) => handler(event.payload))
}

/** Subscribe to RabbitMQ events emitted by the Rust backend. */
export function listenMqEvents(handler: (payload: MqEventPayload) => void): Promise<() => void> {
  return listen<MqEventPayload>(MQ_EVENT_NAME, (event) => handler(event.payload))
}

/** Subscribe to update download progress events emitted by the Rust backend. */
export function listenUpdateProgress(
  handler: (payload: UpdateProgress) => void
): Promise<() => void> {
  return listen<UpdateProgress>('update-progress', (event) => handler(event.payload))
}
