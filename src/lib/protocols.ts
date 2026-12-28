import type { StreamMode } from '../types'

export interface ProtocolMeta {
  value: StreamMode
  label: string
  hint: string
  /** Tailwind classes for the selector dot / text and the panel badge. */
  dot: string
  text: string
  badge: string
}

export const PROTOCOLS: ProtocolMeta[] = [
  {
    value: 'http',
    label: 'HTTP',
    hint: '普通请求 / 响应',
    dot: 'bg-stone-500',
    text: 'text-ink',
    badge: 'border-stone-200 bg-stone-100 text-stone-700',
  },
  {
    value: 'sse',
    label: 'SSE',
    hint: 'Server-Sent Events 事件流',
    dot: 'bg-teal-600',
    text: 'text-teal-700',
    badge: 'border-teal-200 bg-teal-50 text-teal-700',
  },
  {
    value: 'ws',
    label: 'WS',
    hint: 'WebSocket 双向连接',
    dot: 'bg-violet-600',
    text: 'text-violet-700',
    badge: 'border-violet-200 bg-violet-50 text-violet-700',
  },
  {
    value: 'amqp',
    label: 'AMQP',
    hint: 'RabbitMQ 消息发布 / 消费',
    dot: 'bg-amber-600',
    text: 'text-amber-700',
    badge: 'border-amber-200 bg-amber-50 text-amber-700',
  },
]

export const protocolMeta = (mode: StreamMode | undefined): ProtocolMeta =>
  PROTOCOLS.find((item) => item.value === mode) || PROTOCOLS[0]

export const URL_PLACEHOLDER: Record<StreamMode, string> = {
  http: '输入请求 URL，例如 https://api.example.com/v1/users',
  sse: '输入 SSE 事件流地址，例如 https://api.example.com/events',
  ws: '输入 WebSocket 地址，例如 ws://localhost:8080/ws（支持 http/https 自动转换）',
  amqp: '输入 RabbitMQ 连接地址，例如 amqp://guest:guest@127.0.0.1:5672/',
}
