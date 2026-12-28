import type { SseEventItem, StreamEventPayload, StreamSession, WsMessageItem } from '../types'

export const MAX_SSE_EVENTS = 1000
export const MAX_WS_MESSAGES = 500
/** Character budget kept per stream log so a chatty server cannot freeze the UI. */
export const MAX_STREAM_CHARS = 2_000_000

const encoder = new TextEncoder()

export function utf8Length(text: string): number {
  return encoder.encode(text).length
}

/** Create a fresh, not-yet-connected SSE/WS session. */
export function newStreamSession(id: string, mode: 'sse' | 'ws'): StreamSession {
  return {
    id,
    mode,
    status: 'connecting',
    closeReason: null,
    httpStatus: null,
    statusText: '',
    headers: {},
    url: '',
    startedAt: Date.now(),
    elapsedMs: null,
    error: null,
    preview: null,
    events: [],
    droppedEvents: 0,
    messages: [],
    droppedMessages: 0,
    seq: 1,
    bytes: 0,
    closeCode: null,
    closeReasonText: null,
  }
}

function capEvents(events: SseEventItem[], dropped: number) {
  let start = 0
  let total = 0
  for (const ev of events) total += ev.data.length + ev.raw.length
  while (
    start < events.length - 1 &&
    (events.length - start > MAX_SSE_EVENTS || total > MAX_STREAM_CHARS)
  ) {
    total -= events[start].data.length + events[start].raw.length
    start += 1
  }
  return start === 0 ? { events, dropped } : { events: events.slice(start), dropped: dropped + start }
}

function capMessages(messages: WsMessageItem[], dropped: number) {
  let start = 0
  let total = 0
  for (const msg of messages) total += (msg.text.length > 65536 ? 65536 : msg.text.length) + 120
  while (
    start < messages.length - 1 &&
    (messages.length - start > MAX_WS_MESSAGES || total > MAX_STREAM_CHARS)
  ) {
    const first = messages[start]
    total -= (first.text.length > 65536 ? 65536 : first.text.length) + 120
    start += 1
  }
  return start === 0 ? { messages, dropped } : { messages: messages.slice(start), dropped: dropped + start }
}

/** Pure reducer turning a backend stream-event payload into the next session state. */
export function applyStreamEvent(session: StreamSession, payload: StreamEventPayload): StreamSession {
  if (payload.streamId !== session.id) return session
  if (payload.protocol !== session.mode) return session

  if (payload.protocol === 'sse') {
    if (payload.kind === 'open') {
      return {
        ...session,
        status: 'open',
        httpStatus: payload.status,
        statusText: payload.statusText,
        headers: payload.headers || {},
        url: payload.url,
        error: null,
        preview: null,
      }
    }
    if (payload.kind === 'event') {
      const ev = payload.event
      const item: SseEventItem = {
        kind: 'message',
        id: ev.id,
        event: ev.event,
        data: ev.data,
        retry: ev.retry,
        raw: ev.raw,
        at: ev.at,
      }
      const capped = capEvents([...session.events, item], session.droppedEvents)
      return {
        ...session,
        events: capped.events,
        droppedEvents: capped.dropped,
        bytes: session.bytes + utf8Length(ev.data),
      }
    }
    if (payload.kind === 'comment') {
      const item: SseEventItem = {
        kind: 'comment',
        id: null,
        event: 'comment',
        data: payload.text,
        retry: null,
        raw: payload.raw,
        at: payload.at,
      }
      const capped = capEvents([...session.events, item], session.droppedEvents)
      return {
        ...session,
        events: capped.events,
        droppedEvents: capped.dropped,
        bytes: session.bytes + utf8Length(payload.text),
      }
    }
    // closed
    const keepStatus = payload.status > 0
    return {
      ...session,
      status: 'closed',
      closeReason: payload.reason,
      httpStatus: keepStatus ? payload.status : session.httpStatus,
      statusText: keepStatus ? payload.statusText : session.statusText,
      elapsedMs: payload.elapsedMs,
      error: payload.error,
      preview: payload.preview,
      bytes: payload.bytes > 0 ? payload.bytes : session.bytes,
    }
  }

  // ---- WebSocket ----
  if (payload.kind === 'open') {
    return {
      ...session,
      status: 'open',
      httpStatus: payload.status,
      statusText: payload.statusText,
      headers: payload.headers || {},
      url: payload.url,
      error: null,
      preview: null,
    }
  }
  if (payload.kind === 'message') {
    const item: WsMessageItem = {
      seq: session.seq,
      direction: payload.direction,
      dataType: payload.dataType,
      text: payload.text,
      bytes: payload.bytes,
      truncated: payload.truncated,
      at: payload.at,
    }
    const capped = capMessages([...session.messages, item], session.droppedMessages)
    return {
      ...session,
      seq: session.seq + 1,
      messages: capped.messages,
      droppedMessages: capped.dropped,
      bytes: session.bytes + payload.bytes,
    }
  }
  // closed
  return {
    ...session,
    status: 'closed',
    closeReason: payload.reason,
    closeCode: payload.code,
    closeReasonText: payload.reasonText,
    elapsedMs: payload.elapsedMs,
    error: payload.error,
    bytes: payload.bytes > 0 ? payload.bytes : session.bytes,
  }
}

/** Mark a stream closed locally (e.g. the backend invoke itself failed). */
export function failStreamSession(session: StreamSession, message: string): StreamSession {
  return {
    ...session,
    status: 'closed',
    closeReason: 'error',
    error: message,
    elapsedMs: session.elapsedMs ?? Date.now() - session.startedAt,
  }
}

/** Optimistically mark a stream closed right after the user clicks disconnect. */
export function markStreamClosed(session: StreamSession, reason: StreamSession['closeReason']): StreamSession {
  if (session.status === 'closed') return session
  return {
    ...session,
    status: 'closed',
    closeReason: reason,
    elapsedMs: session.elapsedMs ?? Date.now() - session.startedAt,
  }
}

/** Append a local system row (e.g. a failed WebSocket send) to the message log. */
export function appendWsSystemMessage(session: StreamSession, text: string): StreamSession {
  const item: WsMessageItem = {
    seq: session.seq,
    direction: 'system',
    dataType: 'system',
    text,
    bytes: 0,
    truncated: false,
    at: new Date().toISOString(),
  }
  const capped = capMessages([...session.messages, item], session.droppedMessages)
  return { ...session, seq: session.seq + 1, messages: capped.messages, droppedMessages: capped.dropped }
}

/** Clear the visible event/message log without dropping the live connection. */
export function clearStreamSession(session: StreamSession): StreamSession {
  return { ...session, events: [], droppedEvents: 0, messages: [], droppedMessages: 0 }
}

function clock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function formatEventClock(iso: string): string {
  return clock(iso)
}

/** Rebuild the raw SSE text for every received item, suitable for clipboard/export. */
export function formatSseExport(events: SseEventItem[]): string {
  return events
    .map((ev) => (ev.kind === 'comment' ? ev.raw || `: ${ev.data}` : ev.raw))
    .join('\n\n')
}

/** Human-readable WS transcript used by the copy button. */
export function formatWsExport(messages: WsMessageItem[]): string {
  return messages
    .map((msg) => {
      const time = clock(msg.at)
      if (msg.direction === 'system') return `[${time}] 系统：${msg.text}`
      const arrow = msg.direction === 'sent' ? '→ 发送' : '← 接收'
      if (msg.dataType === 'binary') {
        return `[${time}] ${arrow} (${msg.bytes} B, 二进制) ${msg.text}`
      }
      if (msg.dataType === 'ping' || msg.dataType === 'pong') {
        return `[${time}] ${msg.dataType.toUpperCase()} 控制帧 (${msg.bytes} B)`
      }
      return `[${time}] ${arrow} (${msg.bytes} B) ${msg.text}`
    })
    .join('\n')
}
