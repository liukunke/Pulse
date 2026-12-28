import { useMemo, useState } from 'react'
import { Check, Copy, CircleAlert, Inbox, LoaderCircle, Clock3, HardDrive, TriangleAlert } from 'lucide-react'
import type { ResponseData } from '../types'
import {
  formatBytes,
  formatDuration,
  prettyBody,
  tokenizeJson,
  statusColor,
  isBodyTruncated,
  responseKind,
} from '../lib/format'
import { ResponseAttachment } from './ResponseAttachment'

interface ResponsePanelProps {
  response: ResponseData | null
  sending: boolean
}

type ViewTab = 'body' | 'headers'

export function ResponsePanel({ response, sending }: ResponsePanelProps) {
  const [view, setView] = useState<ViewTab>('body')
  const [copied, setCopied] = useState(false)

  // Parse/format only when the response actually changes — not on every
  // render (e.g. when the "copied" flag flips). This is the key to keeping
  // the renderer responsive after a request completes.
  const formatted = useMemo(() => (response ? prettyBody(response) : ''), [response])
  const segments = useMemo(
    () => (response && !response.error ? tokenizeJson(formatted) : []),
    [response, formatted]
  )
  const truncated = useMemo(() => Boolean(response && isBodyTruncated(response)), [response])
  const kind = useMemo(() => (response ? responseKind(response) : 'empty'), [response])
  const isAttachment = kind === 'image' || kind === 'pdf' || kind === 'binary'

  const copyBody = async () => {
    if (!response?.body) return
    try {
      await navigator.clipboard.writeText(formatted)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard may be unavailable in some contexts; silently ignore.
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-surface">
      {/* Status bar */}
      <div className="flex h-[46px] shrink-0 items-center gap-3 border-b border-subtle px-4">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-mid">响应</span>
        {sending ? (
          <div className="flex items-center gap-2 text-xs text-mid">
            <LoaderCircle size={13} className="animate-spin text-brand" />
            等待响应...
          </div>
        ) : response ? (
          <>
            <span
              className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold ${statusColor(response.status)}`}
            >
              {response.status} {response.statusText}
            </span>
            <span className="flex items-center gap-1 text-[11px] text-mid">
              <Clock3 size={12} /> {formatDuration(response.durationMs)}
            </span>
            <span className="flex items-center gap-1 text-[11px] text-mid">
              <HardDrive size={12} /> {formatBytes(response.size)}
            </span>
            {truncated && !response.error && (
              <span className="flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                <TriangleAlert size={11} /> 已截断
              </span>
            )}
          </>
        ) : null}
        {response?.body && !sending && kind === 'text' && (
          <button
            onClick={copyBody}
            title="复制响应内容"
            className="ml-auto flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
          >
            {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
            {copied ? '已复制' : '复制'}
          </button>
        )}
      </div>

      {/* Skeleton while sending */}
      {sending && (
        <div className="space-y-2.5 px-4 py-4">
          <div className="skeleton h-3 w-[32%] rounded" />
          <div className="skeleton h-3 w-[68%] rounded" />
          <div className="skeleton h-3 w-[54%] rounded" />
          <div className="skeleton h-3 w-[74%] rounded" />
          <div className="skeleton h-3 w-[41%] rounded" />
        </div>
      )}

      {/* Empty state */}
      {!sending && !response && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl bg-[#f4f3ee]">
            <Inbox size={20} className="text-mid/60" strokeWidth={1.5} />
          </div>
          <div>
            <p className="text-sm font-medium text-ink">尚无响应</p>
            <p className="mt-1 text-xs text-mid">填写 URL 并点击「发送」，响应会显示在这里</p>
          </div>
        </div>
      )}

      {/* Error state */}
      {!sending && response?.error && (
        <div className="m-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
          <CircleAlert size={16} className="mt-0.5 shrink-0 text-red-600" />
          <div>
            <p className="text-xs font-semibold text-red-800">请求失败</p>
            <p className="mt-1 font-mono text-[11px] leading-relaxed text-red-700 break-all">
              {response.error}
            </p>
            <p className="mt-2 text-[11px] text-red-600/70">
              请检查 URL、网络连接与跨域设置。浏览器端的同源策略由主进程代理，不受限制。
            </p>
          </div>
        </div>
      )}

      {/* Response body / headers */}
      {!sending && response && !response.error && (
        <>
          <div className="flex shrink-0 gap-1 border-b border-subtle px-4">
            {(['body', 'headers'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setView(tab)}
                className={`relative px-3 py-2 text-xs font-medium transition-colors ${
                  view === tab ? 'text-brand' : 'text-mid hover:text-ink'
                }`}
              >
                {{ body: 'Body', headers: 'Headers' }[tab]}
                {tab === 'headers' && (
                  <span className="ml-1.5 rounded-full bg-subtle px-1.5 py-0.5 text-[9px] text-mid">
                    {Object.keys(response.headers).length}
                  </span>
                )}
                {view === tab && (
                  <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />
                )}
              </button>
            ))}
          </div>

          <div
            className={`min-h-0 flex-1 ${
              view === 'body' && isAttachment
                ? 'flex flex-col overflow-hidden'
                : 'overflow-auto'
            }`}
          >
            {view === 'body' ? (
              isAttachment ? (
                <ResponseAttachment response={response} kind={kind} truncated={truncated} />
              ) : response.body ? (
                <>
                  {truncated && (
                    <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[11px] text-amber-800">
                      <TriangleAlert size={13} className="shrink-0" />
                      响应体过大，仅显示前 {formatBytes(response.size)}（上限 5 MB）。完整内容未写入历史记录。
                    </div>
                  )}
                  <pre className="px-4 py-3 font-mono text-[11.5px] leading-[1.7] text-ink whitespace-pre-wrap break-all">
                    {segments.map((seg, i) => (
                      <span key={i} className={TOKEN_CLASS[seg.kind]}>
                        {seg.text}
                      </span>
                    ))}
                  </pre>
                </>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-mid/60">
                  响应体为空
                </div>
              )
            ) : (
              <div className="divide-y divide-subtle/70">
                {Object.entries(response.headers).length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-mid/60">没有响应头</div>
                ) : (
                  Object.entries(response.headers).map(([key, value]) => (
                    <div key={key} className="grid grid-cols-[minmax(140px,28%)_1fr] gap-3 px-4 py-2">
                      <span className="font-mono text-[11px] font-semibold text-mid">{key}</span>
                      <span className="font-mono text-[11px] text-ink break-all">{value}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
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
