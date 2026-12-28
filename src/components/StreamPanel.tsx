import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleAlert,
  Clock3,
  Copy,
  HardDrive,
  Inbox,
  LoaderCircle,
  Send,
  Trash2,
  Unplug,
} from 'lucide-react'
import type { SseEventItem, StreamSession, WsMessageItem } from '../types'
import {
  MAX_RENDER_CHARS,
  formatBytes,
  formatDuration,
  statusColor,
  tokenizeJson,
  tryPrettyJson,
} from '../lib/format'
import { formatEventClock, formatSseExport, formatWsExport } from '../lib/stream'
import { protocolMeta } from '../lib/protocols'

interface StreamPanelProps {
  mode: 'sse' | 'ws'
  stream: StreamSession | null
  onDisconnect: () => void
  onWsSend: (text: string) => Promise<void>
  onClear: () => void
}

type ViewTab = 'log' | 'headers'

export function StreamPanel({ mode, stream, onDisconnect, onWsSend, onClear }: StreamPanelProps) {
  const [view, setView] = useState<ViewTab>('log')
  const [autoScroll, setAutoScroll] = useState(true)
  const [copied, setCopied] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  const protocol = protocolMeta(mode)
  const status = stream?.status ?? null
  const live = status === 'open' || status === 'connecting'
  const logLength = stream ? (mode === 'sse' ? stream.events.length : stream.messages.length) : 0
  const headerCount = stream ? Object.keys(stream.headers).length : 0
  const canSend = stream?.status === 'open'

  useEffect(() => {
    setView('log')
  }, [mode, stream?.id])

  useEffect(() => {
    if (!autoScroll || view !== 'log') return
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [autoScroll, view, mode, logLength, status])

  const copyAll = async () => {
    if (!stream) return
    const text = mode === 'sse' ? formatSseExport(stream.events) : formatWsExport(stream.messages)
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable in this context.
    }
  }

  const submit = async () => {
    if (!canSend || sending || draft.length === 0) return
    setSending(true)
    try {
      await onWsSend(draft)
      setDraft('')
    } catch {
      // 失败信息由上层写入消息日志，保留草稿方便重试。
    } finally {
      setSending(false)
    }
  }

  const sentCount = stream ? stream.messages.filter((m) => m.direction === 'sent').length : 0
  const receivedCount = stream ? stream.messages.filter((m) => m.direction === 'received').length : 0

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-surface">
      {/* Status bar */}
      <div className="flex h-[46px] shrink-0 items-center gap-3 border-b border-subtle px-4">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-mid">响应</span>
        <span
          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${protocol.badge}`}
          title={`${protocol.label} · ${protocol.hint}`}
        >
          {protocol.label}
        </span>
        {!stream ? (
          <span className="text-xs text-mid">未连接</span>
        ) : (
          <>
            {stream.httpStatus !== null && stream.httpStatus > 0 && (
              <span
                className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold ${statusColor(stream.httpStatus)}`}
              >
                {stream.httpStatus} {stream.statusText}
              </span>
            )}
            {stream.status === 'connecting' && (
              <span className="flex items-center gap-1.5 text-xs text-mid">
                <LoaderCircle size={13} className="animate-spin text-brand" />
                {mode === 'sse' ? '正在连接事件流…' : '正在建立 WebSocket 连接…'}
              </span>
            )}
            {stream.status === 'open' && (
              <span
                className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  mode === 'sse' ? 'bg-teal-50 text-teal-700' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                <span className="sending-dot size-1.5 rounded-full bg-current" />
                {mode === 'sse' ? '监听中' : '已连接'}
              </span>
            )}
            {stream.status === 'closed' && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  stream.closeReason === 'error' || stream.closeReason === 'http'
                    ? 'bg-red-50 text-red-700'
                    : 'bg-stone-100 text-stone-600'
                }`}
              >
                {closeLabel(stream)}
              </span>
            )}
            {stream.status === 'open' && (
              <Elapsed startedAt={stream.startedAt} elapsedMs={stream.elapsedMs} running />
            )}
            {stream.status === 'closed' && stream.elapsedMs !== null && (
              <span className="flex items-center gap-1 text-[11px] text-mid">
                <Clock3 size={12} /> {formatDuration(stream.elapsedMs)}
              </span>
            )}
            {mode === 'ws' && stream.status !== 'closed' && (
              <span className="font-mono text-[11px] text-mid" title="已发送 / 已接收消息数">
                ↑ {sentCount} · ↓ {receivedCount}
              </span>
            )}
            <span className="flex items-center gap-1 text-[11px] text-mid" title="累计流量">
              <HardDrive size={12} /> {formatBytes(stream.bytes)}
            </span>
          </>
        )}
      </div>

      {/* View tabs + actions */}
      <div className="flex h-[34px] shrink-0 items-center gap-1 border-b border-subtle px-4">
        <button
          onClick={() => setView('log')}
          className={`relative flex h-full items-center gap-1 px-2 text-xs font-medium transition-colors ${
            view === 'log' ? 'text-brand' : 'text-mid hover:text-ink'
          }`}
        >
          {mode === 'sse' ? '事件' : '消息'}
          <span className="ml-0.5 rounded-full bg-subtle px-1.5 py-0.5 text-[9px] text-mid">{logLength}</span>
          {view === 'log' && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />}
        </button>
        <button
          onClick={() => setView('headers')}
          className={`relative flex h-full items-center gap-1 px-2 text-xs font-medium transition-colors ${
            view === 'headers' ? 'text-brand' : 'text-mid hover:text-ink'
          }`}
        >
          Headers
          <span className="ml-0.5 rounded-full bg-subtle px-1.5 py-0.5 text-[9px] text-mid">{headerCount}</span>
          {view === 'headers' && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />}
        </button>

        <div className="ml-auto flex items-center gap-0.5 text-[11px] text-mid">
          {view === 'log' && (
            <button
              onClick={() => setAutoScroll((v) => !v)}
              title="新内容到达时自动滚动到底部"
              className={`rounded-md px-2 py-1 transition-colors hover:bg-subtle hover:text-ink ${
                autoScroll ? 'text-brand' : ''
              }`}
            >
              {autoScroll ? '● 自动滚动' : '○ 自动滚动'}
            </button>
          )}
          {view === 'log' && (
            <button
              onClick={copyAll}
              disabled={logLength === 0}
              title={mode === 'sse' ? '复制全部事件的原始文本' : '复制全部消息记录'}
              className="flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {copied ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
              {copied ? '已复制' : '复制全部'}
            </button>
          )}
          {view === 'log' && (
            <button
              onClick={onClear}
              disabled={logLength === 0}
              title="清空面板日志（不影响连接）"
              className="flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 size={11} /> 清空
            </button>
          )}
          {live && (
            <button
              onClick={onDisconnect}
              title="断开当前连接"
              className="flex items-center gap-1 rounded-md px-2 py-1 text-red-600 transition-colors hover:bg-red-50"
            >
              <Unplug size={11} /> 断开
            </button>
          )}
        </div>
      </div>

      {/* Headers view */}
      {view === 'headers' ? (
        <div className="min-h-0 flex-1 overflow-auto">
          {headerCount === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-mid/60">没有响应头</div>
          ) : (
            <div className="divide-y divide-subtle/70">
              {Object.entries(stream?.headers || {}).map(([key, value]) => (
                <div key={key} className="grid grid-cols-[minmax(140px,28%)_1fr] gap-3 px-4 py-2">
                  <span className="font-mono text-[11px] font-semibold text-mid">{key}</span>
                  <span className="font-mono text-[11px] text-ink break-all">{value}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div ref={listRef} className="min-h-0 flex-1 overflow-auto">
            {stream?.error && <StreamErrorBanner stream={stream} mode={mode} />}

            {!stream && <EmptyHint mode={mode} kind="idle" />}

            {stream && stream.status === 'connecting' && logLength === 0 && (
              <div className="space-y-2.5 px-4 py-4">
                <div className="skeleton h-3 w-[30%] rounded" />
                <div className="skeleton h-3 w-[62%] rounded" />
                <div className="skeleton h-3 w-[48%] rounded" />
                <div className="skeleton h-3 w-[70%] rounded" />
              </div>
            )}

            {stream && stream.status === 'open' && logLength === 0 && <EmptyHint mode={mode} kind="waiting" />}

            {stream &&
              stream.status === 'closed' &&
              logLength === 0 &&
              !stream.error && <EmptyHint mode={mode} kind="closed" />}

            {stream && logLength > 0 && (
              <div className="pb-2">
                {stream.droppedEvents > 0 && mode === 'sse' && (
                  <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[11px] text-amber-800">
                    日志过多，已省略最早的 {stream.droppedEvents} 条事件
                  </div>
                )}
                {stream.droppedMessages > 0 && mode === 'ws' && (
                  <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[11px] text-amber-800">
                    消息过多，已省略最早的 {stream.droppedMessages} 条
                  </div>
                )}
                {mode === 'sse'
                  ? stream.events.map((ev, index) => (
                      <SseRow key={index} ev={ev} index={index + 1} />
                    ))
                  : stream.messages.map((msg) => <WsRow key={msg.seq} msg={msg} />)}
              </div>
            )}
          </div>

          {mode === 'ws' && (
            <div className="shrink-0 border-t border-subtle bg-[#faf9f5] px-4 py-2.5">
              <div className="flex items-end gap-2">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void submit()
                    }
                  }}
                  rows={2}
                  disabled={!canSend}
                  placeholder={
                    canSend
                      ? '输入要发送的消息，Enter 发送，Shift+Enter 换行'
                      : stream?.status === 'connecting'
                        ? '连接建立后可发送消息'
                        : '连接已断开，重新连接后可发送消息'
                  }
                  spellCheck={false}
                  className="max-h-40 min-h-[54px] flex-1 resize-none rounded-lg border border-subtle bg-white px-3 py-2 font-mono text-xs leading-relaxed placeholder:text-mid/45 focus:border-brand/60 focus:shadow-[0_0_0_3px_#d9775715] disabled:cursor-not-allowed disabled:bg-[#f4f3ee] disabled:text-mid/60"
                />
                <button
                  onClick={() => void submit()}
                  disabled={!canSend || sending || draft.length === 0}
                  className="flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2.5 text-xs font-semibold text-white transition-all hover:bg-brand-hover active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {sending ? <LoaderCircle size={13} className="animate-spin" /> : <Send size={13} strokeWidth={2.2} />}
                  发送
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-mid/60">
                <span>文本帧以 UTF-8 发送；JSON 内容自动格式化显示</span>
                <button
                  type="button"
                  disabled={!draft.trim()}
                  onClick={() => {
                    const pretty = tryPrettyJson(draft)
                    if (pretty !== null) setDraft(pretty)
                  }}
                  className="rounded px-1.5 py-0.5 transition-colors hover:bg-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  格式化 JSON
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function closeLabel(session: StreamSession): string {
  switch (session.closeReason) {
    case 'completed':
      return '服务端关闭事件流'
    case 'cancelled':
      return '已断开'
    case 'remote':
      return session.closeCode != null
        ? `服务端关闭（${session.closeCode}${session.closeReasonText ? ` ${session.closeReasonText}` : ''}）`
        : '服务端关闭连接'
    case 'http':
      return '请求被拒绝'
    default:
      return '连接失败'
  }
}

function Elapsed({
  startedAt,
  elapsedMs,
  running,
}: {
  startedAt: number
  elapsedMs: number | null
  running: boolean
}) {
  const [, force] = useState(0)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => force((n) => n + 1), 250)
    return () => clearInterval(timer)
  }, [running])
  const ms = running ? Math.max(0, Date.now() - startedAt) : elapsedMs ?? 0
  return (
    <span className="flex items-center gap-1 text-[11px] text-mid">
      <Clock3 size={12} /> {formatDuration(ms)}
    </span>
  )
}

function EmptyHint({ mode, kind }: { mode: 'sse' | 'ws'; kind: 'idle' | 'waiting' | 'closed' }) {
  const title =
    kind === 'idle'
      ? '尚无连接'
      : kind === 'waiting'
        ? mode === 'sse'
          ? '已连接，等待服务端推送事件…'
          : '已连接，输入消息并发送，或等待服务端推送'
        : mode === 'sse'
          ? '事件流已关闭，没有收到任何事件'
          : '连接已关闭，没有消息记录'
  const desc =
    kind === 'idle'
      ? mode === 'sse'
        ? '选择 SSE 协议并填写事件流地址，点击「连接」开始接收事件'
        : '选择 WS 协议并填写 ws:// 地址，点击「连接」开始收发消息'
      : null
  return (
    <div className="flex min-h-[260px] flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <div className="flex size-12 items-center justify-center rounded-xl bg-[#f4f3ee]">
        <Inbox size={20} className="text-mid/60" strokeWidth={1.5} />
      </div>
      <div>
        <p className="text-sm font-medium text-ink">{title}</p>
        {desc && <p className="mt-1 text-xs text-mid">{desc}</p>}
      </div>
    </div>
  )
}

function StreamErrorBanner({ stream, mode }: { stream: StreamSession; mode: 'sse' | 'ws' }) {
  return (
    <div className="mx-4 my-3 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5">
      <CircleAlert size={15} className="mt-0.5 shrink-0 text-red-600" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-red-800">{mode === 'sse' ? '事件流连接失败' : '连接失败'}</p>
        <p className="mt-0.5 font-mono text-[11px] leading-relaxed text-red-700 break-all">{stream.error}</p>
        {stream.preview && (
          <pre className="mt-2 max-h-40 overflow-auto rounded-md border border-red-200 bg-white/70 px-2.5 py-2 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap break-all text-red-800">
            {stream.preview.length > 8000 ? `${stream.preview.slice(0, 8000)}\n…` : stream.preview}
          </pre>
        )}
      </div>
    </div>
  )
}

function SseRow({ ev, index }: { ev: SseEventItem; index: number }) {
  if (ev.kind === 'comment') {
    return (
      <div className="flex items-start gap-2 border-b border-subtle/50 px-4 py-1.5 text-[11px] text-mid/80">
        <span className="mt-0.5 shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-stone-500">
          注释
        </span>
        <span className="min-w-0 flex-1 font-mono italic whitespace-pre-wrap break-all">{ev.data || '（空）'}</span>
        <span className="shrink-0 font-mono text-[10px] text-mid/60">{formatEventClock(ev.at)}</span>
      </div>
    )
  }
  return (
    <div className="border-b border-subtle/60 px-4 py-2.5">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[10px] text-mid/60">#{index}</span>
        <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-700">
          {ev.event}
        </span>
        {ev.id !== null && ev.id !== '' && (
          <span className="rounded bg-[#f4f3ee] px-1.5 py-0.5 font-mono text-[10px] text-mid">id: {ev.id}</span>
        )}
        {ev.retry !== null && (
          <span className="rounded bg-[#f4f3ee] px-1.5 py-0.5 font-mono text-[10px] text-mid">
            retry: {ev.retry}ms
          </span>
        )}
        <span className="ml-auto shrink-0 font-mono text-[10px] text-mid/60">{formatEventClock(ev.at)}</span>
      </div>
      <DataBlock text={ev.data} />
    </div>
  )
}

function WsRow({ msg }: { msg: WsMessageItem }) {
  if (msg.direction === 'system') {
    return (
      <div className="px-4 py-1.5 text-center font-mono text-[10.5px] text-red-600">{msg.text}</div>
    )
  }
  if (msg.dataType === 'ping' || msg.dataType === 'pong') {
    return (
      <div className="flex items-center gap-2 px-4 py-1 text-[10.5px] text-mid/70">
        <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[9px] uppercase text-stone-500">
          {msg.dataType}
        </span>
        <span>控制帧 · {msg.bytes} B</span>
        <span className="ml-auto font-mono text-[10px] text-mid/60">{formatEventClock(msg.at)}</span>
      </div>
    )
  }
  const sent = msg.direction === 'sent'
  return (
    <div className={`border-b border-subtle/60 px-4 py-2.5 ${sent ? 'bg-[#fdf8f5]' : ''}`}>
      <div className="flex items-center gap-1.5 text-[10px]">
        {sent ? (
          <ArrowUp size={11} className="text-brand" strokeWidth={2.4} />
        ) : (
          <ArrowDown size={11} className="text-emerald-600" strokeWidth={2.4} />
        )}
        <span className={`font-semibold ${sent ? 'text-brand' : 'text-emerald-700'}`}>
          {sent ? '发送' : '接收'}
        </span>
        {msg.dataType === 'binary' && (
          <span className="rounded bg-violet-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-violet-700">
            二进制
          </span>
        )}
        <span className="font-mono text-mid/60">{formatBytes(msg.bytes)}</span>
        <span className="ml-auto font-mono text-[10px] text-mid/60">{formatEventClock(msg.at)}</span>
      </div>
      {msg.dataType === 'binary' ? (
        <div className="mt-1.5 rounded-md border border-subtle/70 bg-[#faf9f5] px-2.5 py-2 text-[11px] text-mid">
          <div>
            二进制消息 · {formatBytes(msg.bytes)}
            {msg.truncated ? '（仅保留前 64 KB 预览）' : ''}
          </div>
          <details className="mt-1">
            <summary className="cursor-pointer text-[10.5px] select-none hover:text-ink">查看 Base64</summary>
            <pre className="mt-1.5 max-h-48 overflow-auto font-mono text-[10.5px] leading-relaxed break-all text-ink">
              {msg.text}
            </pre>
          </details>
        </div>
      ) : (
        <DataBlock text={msg.text} />
      )}
    </div>
  )
}

const TOKEN_CLASS: Record<string, string> = {
  key: 'text-[#7c4b8f]',
  string: 'text-emerald-700',
  number: 'text-amber-800',
  boolean: 'text-blue-700',
  punct: 'text-mid',
  plain: '',
}

function DataBlock({ text }: { text: string }) {
  const pretty = useMemo(() => tryPrettyJson(text), [text])
  if (!text) {
    return <div className="mt-1.5 font-mono text-[11px] text-mid/60 italic">（空内容）</div>
  }
  if (pretty !== null) {
    const segments = tokenizeJson(pretty)
    return (
      <pre className="mt-1.5 overflow-x-auto rounded-md border border-subtle/70 bg-[#faf9f5] px-2.5 py-2 font-mono text-[11px] leading-[1.65] break-all whitespace-pre-wrap text-ink">
        {segments.map((seg, i) => (
          <span key={i} className={TOKEN_CLASS[seg.kind]}>
            {seg.text}
          </span>
        ))}
      </pre>
    )
  }
  const display =
    text.length > MAX_RENDER_CHARS
      ? `${text.slice(0, MAX_RENDER_CHARS)}\n…（内容过长，仅显示前 ${MAX_RENDER_CHARS} 字符）`
      : text
  return (
    <pre className="mt-1.5 overflow-x-auto rounded-md border border-subtle/70 bg-[#faf9f5] px-2.5 py-2 font-mono text-[11px] leading-[1.65] break-all whitespace-pre-wrap text-ink">
      {display}
    </pre>
  )
}
