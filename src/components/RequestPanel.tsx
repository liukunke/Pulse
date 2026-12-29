import { Send, LoaderCircle, Braces, Type, ListFilter, Ban, ShieldCheck, Save, FileUp, Plug, Unplug, ArrowDownToLine, Radio } from 'lucide-react'
import type { AuthConfig, BodyMode, MqSession, RequestConfig, RequestSubTab, StreamSession } from '../types'
import type { KeyValueRow } from '../types'
import { KeyValueEditor } from './KeyValueEditor'
import { MethodSelect } from './MethodSelect'
import { ProtocolSelect } from './ProtocolSelect'
import { MultipartEditor } from './MultipartEditor'
import { MqRequestEditor } from './MqRequestEditor'
import { AuthEditor } from './AuthEditor'
import { HEADER_PRESETS } from '../lib/headerPresets'
import { URL_PLACEHOLDER, protocolMeta } from '../lib/protocols'

export type { RequestSubTab }

interface RequestPanelProps {
  config: RequestConfig
  onChange: (config: RequestConfig) => void
  onSend: () => void
  onSave: () => void
  sending: boolean
  stream: StreamSession | null
  mq: MqSession | null
  activeTab: RequestSubTab
  onTabChange: (tab: RequestSubTab) => void
  saved: boolean
}

const BODY_MODES: { value: BodyMode; label: string; icon: typeof Braces }[] = [
  { value: 'none', label: 'None', icon: Ban },
  { value: 'json', label: 'JSON', icon: Braces },
  { value: 'text', label: 'Text', icon: Type },
  { value: 'form', label: 'x-www-form-urlencoded', icon: ListFilter },
  { value: 'form-data', label: 'Form Data', icon: FileUp },
]

export function RequestPanel({
  config,
  onChange,
  onSend,
  onSave,
  sending,
  stream,
  mq,
  activeTab,
  onTabChange,
  saved,
}: RequestPanelProps) {
  const patch = (p: Partial<RequestConfig>) => onChange({ ...config, ...p })
  const mode = config.streamMode || 'http'
  const isStream = mode !== 'http'
  const protocol = protocolMeta(mode)
  const tabStream = stream && stream.mode === mode ? stream : null
  const streamLive = Boolean(tabStream && tabStream.status !== 'closed')
  const streamConnecting = tabStream?.status === 'connecting'
  const isMq = mode === 'amqp'
  const mqLive = Boolean(mq && mq.operation === (config.mq.operation || 'publish') && mq.status !== 'closed')
  const mqConnecting = mq?.status === 'connecting'
  const mqOperation = config.mq.operation || 'publish'
  const mqButtonLabel = mqConnecting
    ? '取消'
    : mqLive && mqOperation === 'consume'
      ? '断开'
      : mqOperation === 'publish'
        ? '发布'
        : mqOperation === 'get'
          ? '获取'
          : '订阅'
  const hasBody = mode !== 'ws' && mode !== 'amqp' && !['GET', 'HEAD'].includes(config.method)
  const countRows = (tab: 'params' | 'headers') =>
    config[tab].filter((r) => r.enabled && r.key).length
  const bodyFieldCount =
    config.bodyMode === 'form-data'
      ? config.formData.length
      : config.bodyMode === 'form'
        ? config.urlEncodedFields.filter((r) => r.enabled && r.key.trim()).length
        : 0
  const onUrlChange = (value: string) => {
    // Pasting a ws:// or amqp:// link into an HTTP tab switches the protocol automatically.
    const trimmed = value.trim()
    if (mode === 'http' && /^wss?:\/\//i.test(trimmed)) {
      patch({ url: value, streamMode: 'ws' })
    } else if (mode === 'http' && /^(amqps?|rabbitmq):\/\//i.test(trimmed)) {
      patch({ url: value, streamMode: 'amqp' })
    } else {
      patch({ url: value })
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col border-b border-subtle bg-surface">
      {/* Request line */}
      <div className="flex shrink-0 items-center gap-2 border-b border-subtle px-4 py-3">
        <ProtocolSelect value={mode} onChange={(streamMode) => patch({ streamMode })} />

        {mode !== 'ws' && !isMq && (
          <MethodSelect
            value={config.method}
            onChange={(method) => patch({ method })}
          />
        )}

        <input
          value={config.url}
          onChange={(e) => onUrlChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSend()
          }}
          placeholder={URL_PLACEHOLDER[mode]}
          className="min-w-0 flex-1 rounded-lg border border-subtle bg-[#faf9f5] px-3 py-2 font-mono text-xs placeholder:text-mid/50 focus:border-brand/60 focus:bg-white focus:shadow-[0_0_0_3px_#d9775715]"
          spellCheck={false}
        />

        <button
          onClick={onSave}
          title="保存请求到分组 (Ctrl+S)"
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-all active:scale-[0.97] ${
            saved
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-subtle bg-[#faf9f5] text-mid hover:bg-subtle hover:text-ink'
          }`}
        >
          <Save size={13} /> {saved ? '已保存' : '保存'}
        </button>

        {isMq ? (
          <button
            aria-label={mqButtonLabel}
            onClick={onSend}
            disabled={
              !mqLive &&
              (!config.url.trim() ||
                (mqOperation !== 'publish' && !config.mq.queue.trim()))
            }
            title={
              mqLive && mqOperation === 'consume'
                ? '停止订阅'
                : mqConnecting
                  ? '连接中，点击取消'
                  : mqOperation === 'publish'
                    ? '发布消息到 RabbitMQ'
                    : mqOperation === 'get'
                      ? '从队列获取一条消息'
                      : '订阅并持续消费队列消息'
            }
            className={`flex items-center gap-2 rounded-lg px-5 py-2 text-xs font-semibold transition-all active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 ${
              mqLive && mqOperation === 'consume'
                ? 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                : 'bg-brand text-white hover:bg-brand-hover'
            }`}
          >
            {mqConnecting ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : mqLive && mqOperation === 'consume' ? (
              <Unplug size={14} strokeWidth={2.2} />
            ) : mqOperation === 'publish' ? (
              <Send size={14} strokeWidth={2.2} />
            ) : mqOperation === 'get' ? (
              <ArrowDownToLine size={14} strokeWidth={2.2} />
            ) : (
              <Radio size={14} strokeWidth={2.2} />
            )}
            {mqButtonLabel}
          </button>
        ) : isStream ? (
          <button
            onClick={onSend}
            disabled={!streamLive && !config.url.trim()}
            title={streamLive ? `断开 ${protocol.label} 连接` : `连接 ${protocol.label}`}
            className={`flex items-center gap-2 rounded-lg px-5 py-2 text-xs font-semibold transition-all active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 ${
              streamLive
                ? 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                : 'bg-brand text-white hover:bg-brand-hover'
            }`}
          >
            {streamConnecting ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : streamLive ? (
              <Unplug size={14} strokeWidth={2.2} />
            ) : (
              <Plug size={14} strokeWidth={2.2} />
            )}
            {streamConnecting ? '取消' : streamLive ? '断开' : '连接'}
          </button>
        ) : (
          <button
            onClick={onSend}
            disabled={sending || !config.url.trim()}
            className="flex items-center gap-2 rounded-lg bg-brand px-5 py-2 text-xs font-semibold text-white transition-all hover:bg-brand-hover active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {sending ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : (
              <Send size={14} strokeWidth={2.2} />
            )}
            {sending ? '发送中' : '发送'}
          </button>
        )}
      </div>

      {/* Tabs (HTTP / SSE / WS only; AMQP uses its own composer) */}
      {!isMq && (
      <div className="flex shrink-0 items-center gap-1 border-b border-subtle px-4">
        {(['params', 'headers', 'body', 'auth'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => onTabChange(tab)}
            className={`relative flex items-center gap-1 px-3 py-2 text-xs font-medium transition-colors ${
              activeTab === tab ? 'text-brand' : 'text-mid hover:text-ink'
            }`}
          >
            {tab === 'auth' && <ShieldCheck size={12} />}
            {{ params: 'Params', headers: 'Headers', body: 'Body', auth: 'Authorization' }[tab]}
            {(tab === 'params' || tab === 'headers') && countRows(tab) > 0 && (
              <span className="ml-0.5 rounded-full bg-brand/10 px-1.5 py-0.5 text-[9px] text-brand">
                {countRows(tab)}
              </span>
            )}
            {tab === 'body' && bodyFieldCount > 0 && (
              <span className="ml-0.5 rounded-full bg-brand/10 px-1.5 py-0.5 text-[9px] text-brand">
                {bodyFieldCount}
              </span>
            )}
            {tab === 'auth' && config.auth.type !== 'none' && (
              <span className="ml-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] text-emerald-700">
                {config.auth.type}
              </span>
            )}
            {activeTab === tab && (
              <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />
            )}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-mid/70">
          {isStream ? 'Ctrl / ⌘ + Enter 连接 / 断开' : 'Ctrl / ⌘ + Enter 发送'}
        </span>
      </div>
      )}

      {/* Tab content */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {isMq ? (
          <MqRequestEditor config={config} onChange={onChange} />
        ) : (activeTab === 'params' || activeTab === 'headers') && (
          <KeyValueEditor
            rows={config[activeTab]}
            onChange={(rows: KeyValueRow[]) =>
              patch(activeTab === 'params' ? { params: rows } : { headers: rows })
            }
            keyPlaceholder={activeTab === 'params' ? '参数名' : 'Header 名'}
            valuePlaceholder="值"
            suggestions={activeTab === 'headers' ? HEADER_PRESETS : undefined}
          />
        )}
        {activeTab === 'auth' && (
          <AuthEditor auth={config.auth} onChange={(auth: AuthConfig) => patch({ auth })} />
        )}
        {activeTab === 'body' && (
          <div className="flex h-full flex-col">
            {mode === 'ws' ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-mid/70">
                <Plug size={20} strokeWidth={1.5} />
                <p className="text-xs">WebSocket 握手使用 HTTP GET，不使用请求体</p>
                <p className="text-[11px]">连接后在右侧「消息」面板收发消息；Params、Headers、Authorization 仍会在握手时生效</p>
              </div>
            ) : !hasBody ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 text-mid/60">
                <Ban size={20} strokeWidth={1.5} />
                <p className="text-xs">{config.method} 请求不支持请求体</p>
                <p className="text-[11px]">切换到 POST / PUT / PATCH 以使用 Body</p>
              </div>
            ) : (
              <>
                <div className="flex shrink-0 items-center gap-1 border-b border-subtle px-3 py-2">
                  {BODY_MODES.map((mode) => {
                    const Icon = mode.icon
                    return (
                      <button
                        key={mode.value}
                        onClick={() => patch({ bodyMode: mode.value })}
                        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          config.bodyMode === mode.value
                            ? 'bg-ink text-white'
                            : 'text-mid hover:bg-subtle hover:text-ink'
                        }`}
                      >
                        <Icon size={12} /> {mode.label}
                      </button>
                    )
                  })}
                  {config.bodyMode === 'json' && (
                    <button
                      onClick={() => {
                        try {
                          patch({ body: JSON.stringify(JSON.parse(config.body), null, 2) })
                        } catch {
                          // Invalid JSON: leave content untouched.
                        }
                      }}
                      className="ml-auto rounded-md px-2 py-1 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink"
                    >
                      格式化
                    </button>
                  )}
                </div>
                {config.bodyMode === 'none' ? (
                  <div className="flex flex-1 items-center justify-center text-xs text-mid/60">
                    此请求不携带 Body
                  </div>
                ) : config.bodyMode === 'form-data' ? (
                  <MultipartEditor
                    fields={config.formData}
                    onChange={(formData) => patch({ formData })}
                  />
                ) : config.bodyMode === 'form' ? (
                  <KeyValueEditor
                    rows={config.urlEncodedFields}
                    onChange={(urlEncodedFields) => patch({ urlEncodedFields })}
                    keyPlaceholder="字段名"
                    valuePlaceholder="值"
                  />
                ) : (
                  <textarea
                    value={config.body}
                    onChange={(e) => patch({ body: e.target.value })}
                    spellCheck={false}
                    placeholder={
                      config.bodyMode === 'json' ? '{\n  "key": "value"\n}' : '输入请求体内容...'
                    }
                    className="min-h-0 flex-1 resize-none bg-white px-4 py-3 font-mono text-xs leading-relaxed placeholder:text-mid/40"
                  />
                )}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
