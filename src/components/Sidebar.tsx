import { Search, Trash2, Clock3, Zap, X, Folder, FolderOpen, ChevronDown, ChevronRight, Plus, Pencil, Check, Layers, Activity, Settings } from 'lucide-react'
import { useState } from 'react'
import type { Collection, HistoryEntry, SavedRequest } from '../types'
import { formatTime, formatDuration, methodTone } from '../lib/format'

interface SidebarProps {
  history: HistoryEntry[]
  collections: Collection[]
  onSelectHistory: (entry: HistoryEntry) => void
  onClearHistory: () => void
  onOpenSaved: (collectionId: string, request: SavedRequest) => void
  onCollectionsChange: (collections: Collection[]) => void
  onNewCollection: () => void
  onOpenLoadTest: () => void
  onExitLoadTest: () => void
  loadTestActive: boolean
  onOpenSettings: () => void
  aiConfigured: boolean
  version: string
  updateAvailable: boolean
}

type TopView = 'collections' | 'history'

interface HoverUrl {
  method: string
  url: string
  top: number
}

export function Sidebar({
  history,
  collections,
  onSelectHistory,
  onClearHistory,
  onOpenSaved,
  onCollectionsChange,
  onNewCollection,
  onOpenLoadTest,
  onExitLoadTest,
  loadTestActive,
  onOpenSettings,
  aiConfigured,
  version,
  updateAvailable,
}: SidebarProps) {
  const [view, setView] = useState<TopView>('collections')
  const [hoverUrl, setHoverUrl] = useState<HoverUrl | null>(null)
  const [query, setQuery] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  const filteredHistory = history.filter((h) =>
    `${h.config.method} ${h.config.url}`.toLowerCase().includes(query.toLowerCase())
  )

  const toggle = (id: string) => setExpanded((e) => ({ ...e, [id]: !e[id] }))

  const renameCollection = (id: string, name: string) => {
    if (!name.trim()) return
    onCollectionsChange(collections.map((c) => (c.id === id ? { ...c, name: name.trim() } : c)))
    setEditing(null)
  }

  const deleteCollection = (id: string) => {
    onCollectionsChange(collections.filter((c) => c.id !== id))
  }

  const deleteRequest = (collectionId: string, requestId: string) => {
    onCollectionsChange(
      collections.map((c) =>
        c.id === collectionId ? { ...c, requests: c.requests.filter((r) => r.id !== requestId) } : c
      )
    )
  }

  return (
    <aside className="flex h-full w-[268px] shrink-0 flex-col border-r border-subtle bg-[#f4f3ee]">
      {/* Brand */}
      <div className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-subtle px-4">
        <div className="flex size-7 items-center justify-center rounded-lg bg-ink">
          <Zap size={15} strokeWidth={2.4} className="text-[#faf9f5]" />
        </div>
        <div className="leading-tight">
          <div className="text-[13px] font-semibold tracking-tight">Pulse</div>
          <div className="text-[10px] text-mid">API Studio</div>
        </div>
      </div>

      {/* View switch */}
      <div className="flex shrink-0 gap-1 border-b border-subtle px-2 py-2">
        <ViewButton active={!loadTestActive && view === 'collections'} onClick={() => { setView('collections'); onExitLoadTest() }} icon={<Layers size={12} />} label="集合" />
        <ViewButton active={!loadTestActive && view === 'history'} onClick={() => { setView('history'); onExitLoadTest() }} icon={<Clock3 size={12} />} label="历史" />
        <ViewButton active={loadTestActive} onClick={onOpenLoadTest} icon={<Activity size={12} />} label="压测" />
      </div>

      {view === 'collections' ? (
        <>
          <div className="flex items-center justify-between px-4 pb-2 pt-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-mid">我的分组</span>
            <button
              onClick={onNewCollection}
              title="新建分组"
              className="flex items-center gap-1 rounded p-1 text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
            >
              <Plus size={13} /> <span className="text-[10px]">新建</span>
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {collections.length === 0 ? (
              <div className="mx-2 mt-4 rounded-xl border border-dashed border-subtle px-4 py-8 text-center">
                <Folder size={20} className="mx-auto mb-2 text-mid/60" strokeWidth={1.5} />
                <p className="text-xs text-mid">还没有分组</p>
                <p className="mt-1 text-[11px] text-mid/70">点击「新建」创建分组，再保存请求</p>
              </div>
            ) : (
              <div className="space-y-0.5">
                {collections.map((c) => {
                  const isExpanded = expanded[c.id] !== false
                  const isEditing = editing === c.id
                  return (
                    <div key={c.id}>
                      <div className="group flex items-center gap-1 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-white">
                        <button onClick={() => toggle(c.id)} className="p-0.5 text-mid">
                          {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>
                        {isExpanded ? (
                          <FolderOpen size={14} className="shrink-0 text-brand" />
                        ) : (
                          <Folder size={14} className="shrink-0 text-mid" />
                        )}
                        {isEditing ? (
                          <input
                            autoFocus
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onBlur={() => renameCollection(c.id, draft)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') renameCollection(c.id, draft)
                              if (e.key === 'Escape') setEditing(null)
                            }}
                            className="min-w-0 flex-1 rounded border border-brand/60 bg-white px-1 py-0.5 text-[11px]"
                          />
                        ) : (
                          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink">{c.name}</span>
                        )}
                        <span className="text-[9px] text-mid">{c.requests.length}</span>
                        <button
                          onClick={() => {
                            setEditing(c.id)
                            setDraft(c.name)
                          }}
                          title="重命名分组"
                          className="hidden rounded p-0.5 text-mid hover:bg-subtle group-hover:block"
                        >
                          <Pencil size={10} />
                        </button>
                        <button
                          onClick={() => deleteCollection(c.id)}
                          title="删除分组"
                          className="hidden rounded p-0.5 text-mid hover:bg-red-50 hover:text-red-600 group-hover:block"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                      {isExpanded && (
                        <div className="ml-4 border-l border-subtle pl-1.5">
                          {c.requests.length === 0 ? (
                            <div className="px-2 py-2 text-[10px] text-mid/60">空分组</div>
                          ) : (
                            c.requests.map((r) => (
                              <div
                                key={r.id}
                                className="group/req flex items-center gap-1.5 rounded-md px-2 py-1.5 transition-colors hover:bg-white"
                              >
                                <button
                                  onClick={() => onOpenSaved(c.id, r)}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                >
                                  <MethodTag method={r.config.method} />
                                  <span className="min-w-0 flex-1 truncate text-[11px] text-ink">{r.name}</span>
                                </button>
                                <button
                                  onClick={() => deleteRequest(c.id, r.id)}
                                  title="删除请求"
                                  className="hidden rounded p-0.5 text-mid hover:bg-red-50 hover:text-red-600 group-hover/req:block"
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between px-4 pb-2 pt-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-mid">历史记录</span>
            {history.length > 0 && (
              <button
                onClick={() => (confirmClear ? (onClearHistory(), setConfirmClear(false)) : setConfirmClear(true))}
                onBlur={() => setConfirmClear(false)}
                title={confirmClear ? '再次点击确认清空' : '清空历史'}
                className={`rounded p-1 transition-colors active:scale-95 ${
                  confirmClear ? 'bg-red-50 text-red-600' : 'text-mid hover:bg-subtle hover:text-ink'
                }`}
              >
                {confirmClear ? <Check size={13} /> : <Trash2 size={13} />}
              </button>
            )}
          </div>

          <div className="px-4 pb-3">
            <div className="flex items-center gap-2 rounded-lg border border-subtle bg-white px-2.5 py-1.5 focus-within:border-brand/60">
              <Search size={13} className="text-mid" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索请求..."
                className="w-full bg-transparent text-xs placeholder:text-mid/70"
              />
              {query && (
                <button onClick={() => setQuery('')} className="text-mid hover:text-ink">
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" onScroll={() => setHoverUrl(null)}>
            {history.length === 0 ? (
              <div className="mx-2 mt-6 rounded-xl border border-dashed border-subtle px-4 py-8 text-center">
                <Clock3 size={20} className="mx-auto mb-2 text-mid/60" strokeWidth={1.6} />
                <p className="text-xs text-mid">还没有请求记录</p>
                <p className="mt-1 text-[11px] text-mid/70">发送请求后会自动保存在这里</p>
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-mid">没有匹配的请求</div>
            ) : (
              <div className="space-y-0.5">
                {filteredHistory.map((entry) => (
                  <button
                    key={entry.id}
                    onClick={() => {
                      setHoverUrl(null)
                      onSelectHistory(entry)
                    }}
                    title={`${entry.config.method} ${entry.config.url}`}
                    onMouseEnter={(e) =>
                      setHoverUrl({
                        method: entry.config.method,
                        url: entry.config.url,
                        top: Math.min(Math.max(12, e.clientY - 36), Math.max(12, window.innerHeight - 150)),
                      })
                    }
                    onMouseMove={(e) =>
                      setHoverUrl((prev) =>
                        prev && prev.url === entry.config.url
                          ? { ...prev, top: Math.min(Math.max(12, e.clientY - 36), Math.max(12, window.innerHeight - 150)) }
                          : prev
                      )
                    }
                    onMouseLeave={() => setHoverUrl(null)}
                    className="group flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white active:scale-[0.99]"
                  >
                    <MethodTag method={entry.config.method} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11px] text-ink">{shortUrl(entry.config.url)}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-mid">
                        <span>{formatTime(entry.at)}</span>
                        {entry.status > 0 && (
                          <>
                            <span className="text-subtle">·</span>
                            <span className={entry.status >= 400 ? 'text-red-600' : 'text-emerald-700'}>{entry.status}</span>
                            <span className="text-subtle">·</span>
                            <span>{formatDuration(entry.durationMs)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <div className="h-9 shrink-0 border-t border-subtle px-2">
        <button
          onClick={onOpenSettings}
          title="设置：AI 模型配置与版本更新"
          aria-label="打开设置"
          className="flex h-full w-full items-center gap-1.5 rounded px-2 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink"
        >
          <Settings size={12} strokeWidth={1.8} />
          <span>设置</span>
          {aiConfigured && <span className="size-1.5 rounded-full bg-emerald-500" title="AI 模型已配置" />}
          {updateAvailable && <span className="size-1.5 rounded-full bg-brand" title="发现新版本" />}
          <span className="ml-auto font-mono text-[10px]">v{version}</span>
        </button>
      </div>

      {hoverUrl && (
        <div
          className="pointer-events-none fixed left-[280px] z-[60] max-w-[min(520px,calc(100vw-300px))] rounded-lg border border-subtle bg-ink px-3 py-2 text-[11px] text-[#faf9f5] shadow-xl"
          style={{ top: hoverUrl.top }}
        >
          <div className="mb-1 text-[9px] font-semibold uppercase tracking-wider text-white/55">完整请求连接</div>
          <div className="break-all font-mono leading-relaxed">
            <span className="mr-1.5 font-bold text-brand">{hoverUrl.method}</span>
            {hoverUrl.url}
          </div>
        </div>
      )}
    </aside>
  )
}

function ViewButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-medium transition-colors ${
        active ? 'bg-white text-ink shadow-sm' : 'text-mid hover:bg-white/50'
      }`}
    >
      {icon} {label}
    </button>
  )
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}${u.search}`
  } catch {
    return url
  }
}

function MethodTag({ method }: { method: string }) {
  return (
    <span
      className={`mt-px shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${methodTone(method).tag}`}
    >
      {method}
    </span>
  )
}
