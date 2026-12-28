import { useState } from 'react'
import { Plus, X, Pencil } from 'lucide-react'
import type { RequestTabState } from '../types'
import { methodTone } from '../lib/format'

interface TabBarProps {
  tabs: RequestTabState[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onNew: () => void
  onRename: (id: string, name: string) => void
}

function shortLabel(tab: RequestTabState): string {
  const url = tab.config.url.trim()
  if (!url) return tab.name
  try {
    const u = new URL(url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    return last ? decodeURIComponent(last).slice(0, 24) : u.host
  } catch {
    return url.slice(0, 24)
  }
}

export function TabBar({ tabs, activeId, onSelect, onClose, onNew, onRename }: TabBarProps) {
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  const startEdit = (tab: RequestTabState) => {
    setEditing(tab.id)
    setDraft(tab.name === 'Untitled Request' ? shortLabel(tab) : tab.name)
  }

  const commit = (id: string) => {
    const value = draft.trim()
    if (value) onRename(id, value)
    setEditing(null)
  }

  return (
    <div className="flex h-10 shrink-0 items-stretch border-b border-subtle bg-[#f4f3ee] pl-1 pr-2">
      <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeId
          return (
            <div
              key={tab.id}
              onClick={() => onSelect(tab.id)}
              onDoubleClick={() => startEdit(tab)}
              title="双击重命名"
              className={`group relative flex min-w-[120px] max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-subtle px-2.5 text-xs transition-colors ${
                active ? 'bg-surface text-ink' : 'text-mid hover:bg-white/60'
              }`}
            >
              {active && <span className="absolute inset-x-0 top-0 h-0.5 bg-brand" />}
              <MethodDot method={tab.config.method} mode={tab.config.streamMode} />
              {editing === tab.id ? (
                <input
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => commit(tab.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commit(tab.id)
                    if (e.key === 'Escape') setEditing(null)
                    e.stopPropagation()
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="min-w-0 flex-1 rounded border border-brand/60 bg-white px-1 py-0.5 text-[11px]"
                />
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                    {tab.name === 'Untitled Request' ? shortLabel(tab) : tab.name}
                  </span>
                  {tab.dirty && (
                    <span className="size-1.5 shrink-0 rounded-full bg-brand" title="未保存的更改" />
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      startEdit(tab)
                    }}
                    title="重命名"
                    className="hidden shrink-0 rounded p-0.5 text-mid hover:bg-subtle group-hover:block"
                  >
                    <Pencil size={10} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      onClose(tab.id)
                    }}
                    title="关闭标签"
                    className="shrink-0 rounded p-0.5 text-mid transition-colors hover:bg-red-50 hover:text-red-600"
                  >
                    <X size={12} />
                  </button>
                </>
              )}
            </div>
          )
        })}
      </div>
      <button
        onClick={onNew}
        title="新建请求标签 (Ctrl+T)"
        className="ml-1 flex w-8 shrink-0 items-center justify-center rounded-md text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
      >
        <Plus size={15} />
      </button>
    </div>
  )
}

function MethodDot({ method, mode }: { method: string; mode?: string }) {
  if (mode === 'ws') {
    return <span title="WebSocket" className="size-1.5 shrink-0 rounded-full bg-violet-600" />
  }
  if (mode === 'sse') {
    return <span title="SSE 事件流" className="size-1.5 shrink-0 rounded-full bg-teal-600" />
  }
  if (mode === 'amqp') {
    return <span title="RabbitMQ (AMQP)" className="size-1.5 shrink-0 rounded-full bg-amber-600" />
  }
  return (
    <span
      title={method}
      className={`size-1.5 shrink-0 rounded-full ${methodTone(method).dot}`}
    />
  )
}
