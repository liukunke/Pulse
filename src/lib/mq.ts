import type {
  MqDelivery,
  MqEventPayload,
  MqOperation,
  MqSession,
} from '../types'

export const MAX_MQ_MESSAGES = 500
export const MAX_MQ_CHARS = 2_000_000

const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null
const utf8Length = (text: string) => (encoder ? encoder.encode(text).length : text.length)

export const formatMqClock = (at: string): string => {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return '--:--:--'
  return d.toLocaleTimeString('zh-CN', { hour12: false })
}

export const mqOperationLabel = (op: MqOperation): string =>
  op === 'publish' ? '发布消息' : op === 'get' ? '获取一条' : '订阅消费'

export const newMqSession = (
  id: string,
  operation: MqOperation,
  info: { url: string; exchange: string; routingKey: string; queue: string }
): MqSession => ({
  id,
  operation,
  status: 'connecting',
  closeReason: null,
  url: info.url,
  exchange: info.exchange,
  routingKey: info.routingKey,
  queue: info.queue,
  startedAt: Date.now(),
  elapsedMs: null,
  error: null,
  summary: null,
  deliveries: [],
  droppedMessages: 0,
  seq: 0,
  bytes: 0,
})

const capDeliveries = (session: MqSession, items: MqDelivery[]): MqSession => {
  let list = items
  let dropped = session.droppedMessages
  if (list.length > MAX_MQ_MESSAGES) {
    dropped += list.length - MAX_MQ_MESSAGES
    list = list.slice(-MAX_MQ_MESSAGES)
  }
  let chars = list.reduce((sum, d) => sum + utf8Length(d.body), 0)
  while (chars > MAX_MQ_CHARS && list.length > 1) {
    chars -= utf8Length(list[0].body)
    list = list.slice(1)
    dropped += 1
  }
  return { ...session, deliveries: list, droppedMessages: dropped }
}

/** Pure reducer for `mq-event` payloads emitted by the Rust backend. */
export function applyMqEvent(session: MqSession, payload: MqEventPayload): MqSession {
  if (payload.sessionId !== session.id) return session
  switch (payload.kind) {
    case 'open':
      return {
        ...session,
        status: 'open',
        url: payload.url,
        exchange: payload.exchange,
        routingKey: payload.routingKey,
        queue: payload.queue,
      }
    case 'published': {
      const target = `${payload.exchange || '(default)'} / ${payload.routingKey || '(未指定)'}`
      return {
        ...session,
        status: 'closed',
        closeReason: 'completed',
        summary: `已发布 ${payload.bytes} B → ${target}`,
        elapsedMs: payload.elapsedMs,
        bytes: payload.bytes,
      }
    }
    case 'empty':
      return {
        ...session,
        status: 'closed',
        closeReason: 'completed',
        summary: `队列「${payload.queue || '(未指定)'}」当前没有消息`,
      }
    case 'message': {
      const seq = session.seq + 1
      const delivery: MqDelivery = {
        ...payload.delivery,
        seq,
        body: payload.delivery.body,
      }
      const next = capDeliveries(session, [...session.deliveries, delivery])
      const done = session.operation !== 'consume'
      return {
        ...next,
        seq,
        status: done ? 'closed' : session.status,
        closeReason: done ? 'completed' : session.closeReason,
        bytes: next.bytes + payload.bytes,
      }
    }
    case 'closed':
      return {
        ...session,
        status: 'closed',
        closeReason: payload.reason,
        error: payload.error,
        elapsedMs: payload.elapsedMs,
        bytes: Math.max(session.bytes, payload.bytes),
      }
  }
}

export function failMqSession(session: MqSession, error: string): MqSession {
  return {
    ...session,
    status: 'closed',
    closeReason: 'error',
    error,
    elapsedMs: Date.now() - session.startedAt,
  }
}

export function markMqClosed(session: MqSession, reason: 'cancelled' | 'error' = 'cancelled'): MqSession {
  if (session.status === 'closed') return session
  return {
    ...session,
    status: 'closed',
    closeReason: reason,
    elapsedMs: Date.now() - session.startedAt,
  }
}

export function clearMqSession(session: MqSession): MqSession {
  return {
    ...session,
    deliveries: [],
    droppedMessages: 0,
    seq: 0,
    bytes: 0,
    summary: null,
    error: null,
  }
}

/** Plain-text export for the "copy all" action of the RabbitMQ panel. */
export function formatMqExport(session: MqSession): string {
  const lines: string[] = [
    `[AMQP] ${mqOperationLabel(session.operation)} · ${session.status === 'open' ? '监听中' : session.closeReason || session.status}`,
    `地址：${session.url}`,
  ]
  if (session.summary) lines.push(`结果：${session.summary}`)
  if (session.error) lines.push(`错误：${session.error}`)
  lines.push('')
  for (const d of session.deliveries) {
    lines.push(
      `[#${d.seq}] ${formatMqClock(d.at)}  exchange=${d.exchange || '(default)'}  routingKey=${d.routingKey || '-'}  queue=${d.queue || '-'}  tag=${d.deliveryTag}  ${d.size} B`
    )
    if (d.contentType) lines.push(`Content-Type: ${d.contentType}`)
    if (d.correlationId) lines.push(`Correlation-ID: ${d.correlationId}`)
    if (d.replyTo) lines.push(`Reply-To: ${d.replyTo}`)
    if (d.expiration) lines.push(`Expiration: ${d.expiration}`)
    if (d.priority !== null) lines.push(`Priority: ${d.priority}`)
    for (const [k, v] of Object.entries(d.headers)) lines.push(`${k}: ${v}`)
    lines.push(d.isBinary ? `[二进制消息 Base64] ${d.body}` : d.body)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}
