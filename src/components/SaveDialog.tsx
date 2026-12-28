import { useEffect, useState } from 'react'
import { X, FolderPlus, Save, Folder } from 'lucide-react'
import type { Collection, RequestConfig } from '../types'
import { createCollection, uid } from '../types'

interface SaveDialogProps {
  open: boolean
  collections: Collection[]
  config: RequestConfig
  defaultName: string
  savingTo: string | null
  onClose: () => void
  onSave: (collections: Collection[], requestId: string, collectionId: string) => void
}

export function SaveDialog({
  open,
  collections,
  config,
  defaultName,
  savingTo,
  onClose,
  onSave,
}: SaveDialogProps) {
  const [name, setName] = useState(defaultName)
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [selected, setSelected] = useState('')
  const [newGroup, setNewGroup] = useState('')

  useEffect(() => {
    if (open) {
      setName(defaultName)
      if (savingTo) {
        setMode('existing')
        setSelected(savingTo)
      } else {
        setMode(collections.length ? 'existing' : 'new')
        setSelected(collections[0]?.id || '')
      }
      setNewGroup('')
    }
  }, [open, defaultName, savingTo, collections])

  if (!open) return null

  const commit = () => {
    const finalName = name.trim() || 'Untitled Request'
    let next = collections.map((c) => ({ ...c, requests: [...c.requests] }))
    let targetId = mode === 'existing' ? selected : ''

    if (!targetId) {
      const created = createCollection(mode === 'new' ? newGroup.trim() || 'My Collection' : 'My Collection')
      next = [created, ...next]
      targetId = created.id
    }

    const requestId = uid()
    const saved = { id: requestId, name: finalName, config, at: new Date().toISOString() }
    next = next.map((c) => (c.id === targetId ? { ...c, requests: [saved, ...c.requests] } : c))
    onSave(next, requestId, targetId)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 backdrop-blur-[2px]">
      <div className="w-[440px] rounded-2xl border border-subtle bg-surface p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">保存请求</h2>
          <button onClick={onClose} className="rounded p-1 text-mid hover:bg-subtle">
            <X size={15} />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-mid">请求名称</label>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && commit()}
              placeholder="例如：查询订单列表"
              className="w-full rounded-lg border border-subtle px-3 py-2 text-xs placeholder:text-mid/50 focus:border-brand/60 focus:shadow-[0_0_0_3px_#d9775715]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-mid">保存到分组</label>
            <div className="mb-2 flex gap-1">
              <button
                onClick={() => setMode('existing')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  mode === 'existing' ? 'bg-ink text-white' : 'border border-subtle text-mid hover:bg-subtle'
                }`}
              >
                <Folder size={11} /> 已有分组
              </button>
              <button
                onClick={() => setMode('new')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  mode === 'new' ? 'bg-ink text-white' : 'border border-subtle text-mid hover:bg-subtle'
                }`}
              >
                <FolderPlus size={11} /> 新建分组
              </button>
            </div>
            {mode === 'existing' ? (
              collections.length ? (
                <select
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                  className="w-full rounded-lg border border-subtle bg-white px-3 py-2 text-xs"
                >
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}（{c.requests.length}）
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-[11px] text-mid">暂无分组，请新建</p>
              )
            ) : (
              <input
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value)}
                placeholder="分组名称，例如：用户接口"
                className="w-full rounded-lg border border-subtle px-3 py-2 text-xs placeholder:text-mid/50 focus:border-brand/60"
              />
            )}
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-subtle px-4 py-2 text-xs text-mid hover:bg-subtle"
          >
            取消
          </button>
          <button
            onClick={commit}
            className="flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover active:scale-[0.97]"
          >
            <Save size={13} /> 保存
          </button>
        </div>
      </div>
    </div>
  )
}
