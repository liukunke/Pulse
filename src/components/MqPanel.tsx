import { useEffect, useRef, useState } from 'react'
import {
  Check,
  CircleAlert,
  Clock3,
  Copy,
  HardDrive,
  Inbox,
  LoaderCircle,
  Trash2,
  Unplug,
} from 'lucide-react'
import type { MqDelivery, MqSession } from '../types'
import {
  MAX_RENDER_CHARS,
  formatBytes,
  formatDuration,
  tokenizeJson,
  tryPrettyJson,
} from '../lib/format'
import { formatMqClock, formatMqExport, mqOperationLabel } from '../lib/mq'
import { protocolMeta } from '../lib/protocols'

interface MqPanelProps {
  session: MqSession | null
  onDisconnect: () => void
  onClear: () => void
}

type ViewTab = 'messages' | 'connection'

function Elapsed({ startedAt, elapsedMs, running }: { startedAt: number; elapsedMs: number | null; running: boolean }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [running])
  return (
    <span className="flex items-center gap-1 text-[11px] text-mid" title="耗时">
      <Clock3 size={12} /> {formatDuration(elapsedMs ?? Math.max(0, now - startedAt))}
    </span>
  )
}

function closeLabel(session: MqSession): string {
  switch (session.closeReason) {
    case 'completed':
      return session.operation === 'publish' ? '发布完成' : '已完成'
    case 'cancelled':
      return '已断开'
    case 'error':
      return '操作失败'
    case 'remote':
      return '服务端关闭连接'
    default:
      return '已结束'
  }
}

const TOKEN_CLASS: Record<string, string> = {
  key: 'text-[#7c4b8f]',
  string: 'text-emerald-700',
  number: 'text-amber-800',
  boolean: 'text-blue-700',
  punct: 'text-mid',
  plain: '',
}

function DataBlock({ body }: { body: string }) {
  const pretty = tryPrettyJson(body)
  const shown = (pretty || body).slice(0, MAX_RENDER_CHARS)
  if (pretty) {
    return (
      <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-all rounded border border-subtle/70 bg-[#faf9f5] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink">
        {tokenizeJson(shown).map((seg, i) => (
          <span key={i} className={TOKEN_CLASS[seg.kind]}>
            {seg.text}
          </span>
        ))}
      </pre>
    )
  }
  return (
    <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded border border-subtle/70 bg-[#faf9f5] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink">
      {shown}
    </pre>
  )
}

function DeliveryRow({ delivery }: { delivery: MqDelivery }) {
  const props = [
    delivery.contentType && `Content-Type: ${delivery.contentType}`,
    delivery.persistent ? 'Persistent: true' : '',
    delivery.priority !== null && delivery.priority !== undefined ? `Priority: ${delivery.priority}` : '',
    delivery.expiration && `Expiration: ${delivery.expiration}`,
    delivery.correlationId && `Correlation-ID: ${delivery.correlationId}`,
    delivery.replyTo && `Reply-To: ${delivery.replyTo}`,
    delivery.messageId && `Message-ID: ${delivery.messageId}`,
    ...Object.entries(delivery.headers || {}).map(([k, v]) => `${k}: ${v}`),
  ].filter(Boolean) as string[]

  return (
    <div className="border-b border-subtle/70 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[10px] font-bold text-mid">#{delivery.seq}</span>
        <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700">
          {delivery.routingKey || '(无 routing key)'}
        </span>
        {delivery.exchange && (
          <span className="rounded border border-subtle bg-[#faf9f5] px-1.5 py-0.5 font-mono text-[10px] text-mid">
            {delivery.exchange}
          </span>
        )}
        {delivery.queue && (
          <span className="font-mono text-[10px] text-mid">队列 {delivery.queue}</span>
        )}
        <span className="font-mono text-[10px] text-mid/70">tag {delivery.deliveryTag}</span>
        <span className="ml-auto font-mono text-[10px] text-mid/70">
          {formatBytes(delivery.size)} · {formatMqClock(delivery.at)}
        </span>
      </div>
      {delivery.isBinary && (
        <div className="mt-1.5 text-[10px] text-amber-700">
          非 UTF-8 文本消息，以下以 Base64 展示（超过 64 KB 已截断）
        </div>
      )}
      {props.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {props.map((p, i) => (
            <span
              key={i}
              className="rounded bg-subtle/60 px-1.5 py-0.5 font-mono text-[10px] text-mid"
            >
              {p}
            </span>
          ))}
        </div>
      )}
      <DataBlock body={delivery.body} />
    </div>
  )
}

export function MqPanel({ session, onDisconnect, onClear }: MqPanelProps) {
  const [view, setView] = useState<ViewTab>('messages')
  const [autoScroll, setAutoScroll] = useState(true)
  const [copied, setCopied] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const protocol = protocolMeta('amqp')
  const status = session?.status ?? null
  const live = status === 'open' || status === 'connecting'
  const count = session?.deliveries.length ?? 0

  useEffect(() => {
    setView('messages')
  }, [session?.id])

  useEffect(() => {
    if (!autoScroll || view !== 'messages') return
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [autoScroll, view, count, status])

  const copyAll = async () => {
    if (!session) return
    const text = formatMqExport(session)
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable in this context.
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-surface">
      {/* Status bar */}
      <div className="flex h-[46px] shrink-0 items-center gap-3 border-b border-subtle px-4">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-mid">响应</span>
        <span
          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${protocol.badge}`}
          title={`${protocol.label} · ${protocol.hint}`}
        >
          AMQP
        </span>
        {session ? (
          <>
            <span className="font-mono text-[11px] text-mid">
              {mqOperationLabel(session.operation)}
            </span>
            {status === 'connecting' && (
              <span className="flex items-center gap-1.5 text-xs text-mid">
                <LoaderCircle size={13} className="animate-spin text-brand" /> 正在连接 RabbitMQ…
              </span>
            )}
            {status === 'open' && (
              <span className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                <span className="sending-dot size-1.5 rounded-full bg-current" />{' '}
                {session.operation === 'consume' ? '监听中' : '已连接'}
              </span>
            )}
            {status === 'closed' && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  session.closeReason === 'error'
                    ? 'bg-red-50 text-red-700'
                    : 'bg-stone-100 text-stone-600'
                }`}
              >
                {closeLabel(session)}
              </span>
            )}
            {status === 'open' ? (
              <Elapsed startedAt={session.startedAt} elapsedMs={session.elapsedMs} running />
            ) : (
              session.elapsedMs !== null && (
                <span className="flex items-center gap-1 text-[11px] text-mid">
                  <Clock3 size={12} /> {formatDuration(session.elapsedMs)}
                </span>
              )
            )}
            <span className="flex items-center gap-1 text-[11px] text-mid" title="消息条数">
              <Inbox size={12} /> {count}
            </span>
            <span className="flex items-center gap-1 text-[11px] text-mid" title="累计流量">
              <HardDrive size={12} /> {formatBytes(session.bytes)}
            </span>
          </>
        ) : (
          <span className="text-xs text-mid">填写 amqp:// 地址与操作参数后连接</span>
        )}
      </div>

      {/* View tabs + actions */}
      <div className="flex h-[34px] shrink-0 items-center gap-1 border-b border-subtle px-4">
        <button
          onClick={() => setView('messages')}
          className={`relative flex h-full items-center gap-1 px-2 text-xs font-medium transition-colors ${
            view === 'messages' ? 'text-brand' : 'text-mid hover:text-ink'
          }`}
        >
          消息
          <span className="ml-0.5 rounded-full bg-subtle px-1.5 py-0.5 text-[9px] text-mid">{count}</span>
          {view === 'messages' && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />}
        </button>
        <button
          onClick={() => setView('connection')}
          className={`relative flex h-full items-center gap-1 px-2 text-xs font-medium transition-colors ${
            view === 'connection' ? 'text-brand' : 'text-mid hover:text-ink'
          }`}
        >
          连接信息
          {view === 'connection' && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />}
        </button>

        <div className="ml-auto flex items-center gap-2 text-[11px] text-mid">
          {view === 'messages' && (
            <label className="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="size-3 accent-[#d97757]"
              />
              自动滚动
            </label>
          )}
          <button
            onClick={copyAll}
            disabled={!session || (!session.deliveries.length && !session.summary && !session.error)}
            title="复制全部消息与结果"
            className="flex items-center gap-1 rounded px-1.5 py-1 transition-colors hover:bg-subtle hover:text-ink disabled:opacity-40"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? '已复制' : '复制全部'}
          </button>
          <button
            onClick={onClear}
            disabled={!session}
            title="清空消息（保持连接）"
            className="flex items-center gap-1 rounded px-1.5 py-1 transition-colors hover:bg-subtle hover:text-ink disabled:opacity-40"
          >
            <Trash2 size={12} /> 清空
          </button>
          {live && session?.operation === 'consume' && (
            <button
              aria-label="停止订阅"
              onClick={onDisconnect}
              className="flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 font-medium text-red-700 transition-colors hover:bg-red-100"
            >
              <Unplug size={12} /> 断开
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
        {view === 'connection' ? (
          <div className="space-y-2 px-4 py-3 text-xs">
            {[
              ['连接地址', session?.url || '—'],
              ['操作', session ? mqOperationLabel(session.operation) : '—'],
              ['Exchange', session?.exchange || '(default)'],
              ['Routing Key', session?.routingKey || '—'],
              ['Queue', session?.queue || '—'],
              ['状态', session ? closeLabel(session) : '未连接'],
              ['累计流量', session ? formatBytes(session.bytes) : '0 B'],
            ].map(([k, v]) => (
              <div key={k} className="flex gap-3 border-b border-subtle/60 py-1.5">
                <span className="w-20 shrink-0 text-mid">{k}</span>
                <span className="min-w-0 break-all font-mono text-ink">{v}</span>
              </div>
            ))}
            <p className="pt-2 text-[11px] text-mid/70">
              消息内容仅保留在当前标签页内存，不写入历史或集合；订阅消费采用自动确认（no-ack）。
            </p>
          </div>
        ) : (
          <>
            {session?.error && (
              <div className="flex items-start gap-2 border-b border-red-100 bg-red-50/70 px-4 py-2.5 text-xs text-red-700">
                <CircleAlert size={14} className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">{session.error}</span>
              </div>
            )}
            {session?.summary && (
              <div className="border-b border-subtle/70 bg-emerald-50/60 px-4 py-2.5 text-xs font-medium text-emerald-800">
                {session.summary}
              </div>
            )}
            {session?.droppedMessages ? (
              <div className="border-b border-amber-100 bg-amber-50 px-4 py-1.5 text-[11px] text-amber-800">
                为控制内存占用，已丢弃最早的 {session.droppedMessages} 条消息。
              </div>
            ) : null}
            {count === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center text-mid/70">
                <Inbox size={22} strokeWidth={1.5} className="text-mid/50" />
                <p className="text-xs">
                  {status === 'connecting'
                    ? '正在连接 RabbitMQ…'
                    : session?.operation === 'publish'
                      ? '填写 Exchange / Routing Key 与消息体后点击「发布」'
                      : session?.operation === 'get'
                        ? '点击「获取」从队列拉取一条消息'
                        : '点击「订阅」后将实时展示消费到的消息'}
                </p>
              </div>
            ) : (
              session?.deliveries.map((d) => <DeliveryRow key={d.seq} delivery={d} />)
            )}
          </>
        )}
      </div>
    </section>
  )
}
