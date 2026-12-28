import { Braces, ChevronDown, Send, ArrowDownToLine, Radio } from 'lucide-react'
import type { MqConfig, MqOperation, RequestConfig } from '../types'
import { KeyValueEditor } from './KeyValueEditor'

interface MqRequestEditorProps {
  config: RequestConfig
  onChange: (config: RequestConfig) => void
}

const OPERATIONS: { value: MqOperation; label: string; icon: typeof Send }[] = [
  { value: 'publish', label: '发布消息', icon: Send },
  { value: 'get', label: '获取一条', icon: ArrowDownToLine },
  { value: 'consume', label: '订阅消费', icon: Radio },
]

const inputCls =
  'min-w-0 rounded border border-subtle bg-[#faf9f5] px-2 py-1.5 font-mono text-xs placeholder:text-mid/50 focus:border-brand/60 focus:bg-white'

/** RabbitMQ action composer: operation + routing fields + AMQP properties + payload. */
export function MqRequestEditor({ config, onChange }: MqRequestEditorProps) {
  const mq = config.mq
  const patchMq = (p: Partial<MqConfig>) => onChange({ ...config, mq: { ...mq, ...p } })
  const operation = mq.operation || 'publish'

  const formatJson = () => {
    try {
      patchMq({ body: JSON.stringify(JSON.parse(mq.body), null, 2) })
    } catch {
      // Invalid JSON: leave payload untouched.
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* Operation selector */}
      <div className="flex shrink-0 items-center gap-1 border-b border-subtle bg-[#faf9f5] px-3 py-2">
        {OPERATIONS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            onClick={() => patchMq({ operation: value })}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
              operation === value ? 'bg-ink text-white' : 'text-mid hover:bg-subtle hover:text-ink'
            }`}
          >
            <Icon size={12} /> {label}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-mid/70">
          AMQP 0-9-1 · 自动确认 · Ctrl / ⌘ + Enter 执行
        </span>
      </div>

      {/* Routing fields */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-subtle/70 px-4 py-2">
        {operation === 'publish' ? (
          <>
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <span className="w-16 shrink-0 text-[11px] font-medium text-mid">Exchange</span>
              <input
                aria-label="交换机"
                value={mq.exchange}
                onChange={(e) => patchMq({ exchange: e.target.value })}
                placeholder="留空使用默认交换机"
                className={`${inputCls} flex-1`}
                spellCheck={false}
              />
            </label>
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <span className="w-20 shrink-0 text-[11px] font-medium text-mid">Routing Key</span>
              <input
                aria-label="Routing Key"
                value={mq.routingKey}
                onChange={(e) => patchMq({ routingKey: e.target.value })}
                placeholder="例如 order.created 或队列名"
                className={`${inputCls} flex-1`}
                spellCheck={false}
              />
            </label>
          </>
        ) : (
          <label className="flex min-w-0 flex-1 items-center gap-2">
            <span className="w-16 shrink-0 text-[11px] font-medium text-mid">Queue</span>
            <input
              aria-label="队列名"
              value={mq.queue}
              onChange={(e) => patchMq({ queue: e.target.value })}
              placeholder="输入要消费的队列名"
              className={`${inputCls} flex-1`}
              spellCheck={false}
            />
          </label>
        )}
      </div>

      {/* AMQP message properties */}
      {operation === 'publish' && (
        <details className="shrink-0 border-b border-subtle/70 bg-[#faf9f5]/60">
          <summary className="flex cursor-pointer items-center gap-1 px-4 py-1.5 text-[11px] font-medium text-mid hover:text-ink">
            <ChevronDown size={12} /> 消息属性（Content-Type / 持久化 / TTL / Headers）
          </summary>
          <div className="space-y-2 px-4 pb-2">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-mid">Content-Type</span>
                <input
                  aria-label="Content-Type"
                  value={mq.contentType}
                  onChange={(e) => patchMq({ contentType: e.target.value })}
                  placeholder="application/json"
                  className={`${inputCls} w-40`}
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-mid">Expiration (ms)</span>
                <input
                  aria-label="Expiration"
                  value={mq.expiration}
                  onChange={(e) => patchMq({ expiration: e.target.value })}
                  placeholder="例如 60000"
                  className={`${inputCls} w-24`}
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-mid">Priority</span>
                <input
                  aria-label="Priority"
                  type="number"
                  min={0}
                  max={255}
                  value={mq.priority ?? ''}
                  onChange={(e) =>
                    patchMq({ priority: e.target.value === '' ? null : Number(e.target.value) })
                  }
                  className={`${inputCls} w-16`}
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-mid">Correlation ID</span>
                <input
                  aria-label="Correlation ID"
                  value={mq.correlationId}
                  onChange={(e) => patchMq({ correlationId: e.target.value })}
                  className={`${inputCls} w-36`}
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-mid">Reply To</span>
                <input
                  aria-label="Reply To"
                  value={mq.replyTo}
                  onChange={(e) => patchMq({ replyTo: e.target.value })}
                  className={`${inputCls} w-36`}
                />
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-ink">
                <input
                  aria-label="持久化"
                  type="checkbox"
                  checked={mq.persistent}
                  onChange={(e) => patchMq({ persistent: e.target.checked })}
                  className="size-3.5 accent-[#d97757]"
                />
                持久化
              </label>
            </div>
            <div className="h-32 overflow-hidden rounded border border-subtle/70 bg-white">
              <KeyValueEditor
                rows={mq.headers}
                onChange={(headers) => patchMq({ headers })}
                keyPlaceholder="Header 名"
                valuePlaceholder="值"
              />
            </div>
          </div>
        </details>
      )}

      {/* Payload or operation hint */}
      {operation === 'publish' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-subtle/70 px-3 py-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-mid">
              消息体（UTF-8 文本 / JSON）
            </span>
            <button
              type="button"
              onClick={formatJson}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-mid transition-colors hover:bg-subtle hover:text-ink"
            >
              <Braces size={11} /> 格式化 JSON
            </button>
          </div>
          <textarea
            aria-label="消息体"
            value={mq.body}
            onChange={(e) => patchMq({ body: e.target.value })}
            spellCheck={false}
            placeholder={'{\n  "event": "order.created"\n}'}
            className="min-h-0 flex-1 resize-none bg-white px-4 py-3 font-mono text-xs leading-relaxed placeholder:text-mid/40"
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-mid/70">
          <Radio size={20} strokeWidth={1.5} />
          <p className="text-xs">
            {operation === 'get'
              ? '从指定队列拉取一条消息后立即断开；队列为空时会显示提示'
              : '持续消费指定队列的消息，右侧实时展示每条消息及其 AMQP 属性；点击「断开」停止订阅'}
          </p>
          <p className="text-[11px]">连接地址在上方地址栏填写，例如 amqp://guest:guest@127.0.0.1:5672</p>
        </div>
      )}
    </div>
  )
}
