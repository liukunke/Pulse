import { useMemo, useRef, useState } from 'react'
import { FileUp, Paperclip, Plus, Trash2, AlertCircle } from 'lucide-react'
import { formatBytes } from '../lib/format'
import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_TOTAL_BYTES,
  newMultipartField,
  uid,
  type MultipartField,
} from '../types'

interface MultipartEditorProps {
  fields: MultipartField[]
  onChange: (fields: MultipartField[]) => void
}

const readAsBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(new Error(`读取「${file.name}」失败`))
    reader.readAsDataURL(file)
  })

export function MultipartEditor({ fields, onChange }: MultipartEditorProps) {
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({})
  const placeholderId = useRef(`multipart-placeholder-${uid()}`).current

  // Same row behaviour as Headers/Params: always show one editable empty row
  // without persisting it. A stable id keeps input focus when the virtual row
  // is promoted to a real field on the first edit.
  const isVirtualPlaceholder = fields.length === 0
  const viewFields = useMemo(
    () => (isVirtualPlaceholder ? [newMultipartField('text', { id: placeholderId })] : fields),
    [fields, isVirtualPlaceholder, placeholderId]
  )
  const isDirty = (f: MultipartField) =>
    f.fieldType !== 'text' ||
    !f.enabled ||
    !!f.key.trim() ||
    !!f.value.trim() ||
    !!f.fileName ||
    !!f.fileBase64
  /** Rows to persist; a pristine virtual row is dropped instead of stored. */
  const persisted = () =>
    isVirtualPlaceholder && !isDirty(viewFields[0]) ? [] : viewFields

  const update = (id: string, patch: Partial<MultipartField>) => {
    const next = viewFields.map((f) => (f.id === id ? { ...f, ...patch } : f))
    onChange(isVirtualPlaceholder && !isDirty(next[0]) ? [] : next)
  }

  const remove = (id: string) => {
    setError('')
    if (isVirtualPlaceholder) return
    onChange(viewFields.filter((f) => f.id !== id))
  }

  const addField = (fieldType: 'text' | 'file') => {
    setError('')
    onChange([...persisted(), newMultipartField(fieldType)])
  }

  const totalBytes = viewFields.reduce((sum, f) => sum + (f.fieldType === 'file' ? f.fileSize : 0), 0)

  const attachFiles = async (initialTargetId: string | null, files: File[]) => {
    if (!files.length) return
    setError('')
    // A pristine virtual row can be promoted to the first file, so dropping or
    // picking files never leaves a stray empty text field behind.
    let targetId =
      initialTargetId ||
      (isVirtualPlaceholder && !isDirty(viewFields[0]) ? placeholderId : null)
    let next = targetId ? [...viewFields] : [...persisted()]
    let currentTotal = next.reduce(
      (sum, f) => sum + (f.fieldType === 'file' && f.id !== targetId ? f.fileSize : 0),
      0
    )

    try {
      for (const file of files) {
        if (file.size > MAX_UPLOAD_FILE_BYTES) {
          throw new Error(
            `「${file.name}」超过单文件 ${formatBytes(MAX_UPLOAD_FILE_BYTES)} 上限（当前 ${formatBytes(file.size)}）`
          )
        }
        if (currentTotal + file.size > MAX_UPLOAD_TOTAL_BYTES) {
          throw new Error(`附件总大小超过 ${formatBytes(MAX_UPLOAD_TOTAL_BYTES)} 上限`)
        }
        const base64 = await readAsBase64(file)
        const mime = file.type || 'application/octet-stream'
        const patch = {
          fieldType: 'file' as const,
          fileName: file.name,
          fileMime: mime,
          fileSize: file.size,
          fileBase64: base64,
          enabled: true,
        }
        if (targetId) {
          next = next.map((f) =>
            f.id === targetId
              ? {
                  ...f,
                  ...patch,
                  key: f.key.trim() || file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'file',
                }
              : f
          )
          targetId = null
        } else {
          next.push(
            newMultipartField('file', {
              ...patch,
              key: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'file',
            })
          )
        }
        currentTotal += file.size
      }
      onChange(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const files = Array.from(e.dataTransfer.files || [])
    if (!files.length) return
    const emptyFileRow = viewFields.find(
      (f) => f.fieldType === 'file' && !f.fileBase64 && f.enabled
    )
    void attachFiles(emptyFileRow ? emptyFileRow.id : null, files)
  }

  return (
    <div
      className="relative flex h-full flex-col"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
      }}
      onDrop={handleDrop}
    >
      <div className="grid shrink-0 grid-cols-[28px_1fr_88px_1.8fr_32px] gap-2 border-b border-subtle bg-[#faf9f5] px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-mid">
        <span />
        <span>Key</span>
        <span>类型</span>
        <span>值 / 附件</span>
        <span />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {viewFields.map((field) => (
          <div
            key={field.id}
            className="grid grid-cols-[28px_1fr_88px_1.8fr_32px] items-start gap-2 border-b border-subtle/70 px-3 py-2"
          >
            <input
              type="checkbox"
              checked={field.enabled}
              onChange={(e) => update(field.id, { enabled: e.target.checked })}
              className="mt-1.5 size-3.5 accent-[#d97757]"
              aria-label="启用此字段"
            />
            <input
              value={field.key}
              onChange={(e) => update(field.id, { key: e.target.value })}
              placeholder="字段名"
              className="mt-0.5 w-full rounded border border-transparent bg-transparent px-1.5 py-1 font-mono text-xs placeholder:text-mid/50 focus:border-brand/50 focus:bg-white"
            />
            <select
              value={field.fieldType}
              onChange={(e) =>
                update(field.id, {
                  fieldType: e.target.value as 'text' | 'file',
                  ...(e.target.value === 'file'
                    ? {}
                    : { fileName: '', fileMime: '', fileSize: 0, fileBase64: '' }),
                })
              }
              className="mt-0.5 rounded border border-subtle bg-[#faf9f5] px-1.5 py-1 text-[11px] text-ink"
            >
              <option value="text">Text</option>
              <option value="file">File</option>
            </select>

            {field.fieldType === 'text' ? (
              <input
                value={field.value}
                onChange={(e) => update(field.id, { value: e.target.value })}
                placeholder="字段值"
                className="mt-0.5 w-full rounded border border-transparent bg-transparent px-1.5 py-1 font-mono text-xs placeholder:text-mid/50 focus:border-brand/50 focus:bg-white"
              />
            ) : (
              <div className="flex min-w-0 flex-col gap-1">
                <input
                  ref={(el) => {
                    fileInputs.current[field.id] = el
                  }}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files || [])
                    e.target.value = ''
                    void attachFiles(field.id, picked)
                  }}
                />
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => fileInputs.current[field.id]?.click()}
                    className="flex shrink-0 items-center gap-1 rounded-md border border-subtle bg-[#faf9f5] px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-subtle"
                  >
                    <FileUp size={11} /> 选择文件
                  </button>
                  {field.fileName ? (
                    <span className="truncate font-mono text-[11px] text-ink" title={field.fileName}>
                      {field.fileName}
                      <span className="ml-1 text-mid">({formatBytes(field.fileSize)})</span>
                    </span>
                  ) : (
                    <span className="text-[11px] text-mid/60">未选择附件</span>
                  )}
                </div>
                {field.fileName && !field.fileBase64 && (
                  <span className="flex items-center gap-1 text-[10px] text-amber-700">
                    <AlertCircle size={10} /> 附件内容未保存，请重新选择文件后再发送
                  </span>
                )}
                {field.fileName && field.fileBase64 && field.fileMime && (
                  <span className="font-mono text-[10px] text-mid/70">{field.fileMime}</span>
                )}
              </div>
            )}

            <button
              onClick={() => remove(field.id)}
              title="删除此字段"
              className="mt-0.5 rounded p-1.5 text-mid transition-colors hover:bg-red-50 hover:text-red-600 active:scale-95"
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}

        {/* Add controls follow the rows inside the scroll area, as in Headers. */}
        <div className="flex flex-wrap items-center gap-1 px-3 py-2">
          <button
            onClick={() => addField('text')}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
          >
            <Plus size={13} /> 添加字段
          </button>
          <button
            onClick={() => addField('file')}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
          >
            <Paperclip size={13} /> 添加附件
          </button>
          <span className="ml-auto text-[10px] text-mid/60">也可直接拖入文件到此处</span>
        </div>
      </div>

      {error && (
        <div className="flex shrink-0 items-center gap-1.5 border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          <AlertCircle size={12} /> {error}
        </div>
      )}

      <div
        className="shrink-0 truncate border-t border-subtle px-3 py-2 text-[10px] text-mid/70"
        title="由后端自动生成 multipart boundary；附件二进制仅用于本次发送，不写入历史或集合，重新打开需再次选择文件。Headers 中的 Content-Type 会被忽略以保留正确 boundary。"
      >
        {totalBytes > 0 ? `附件合计 ${formatBytes(totalBytes)} · ` : ''}
        单文件 ≤ {formatBytes(MAX_UPLOAD_FILE_BYTES)} · 总计 ≤ {formatBytes(MAX_UPLOAD_TOTAL_BYTES)} · 二进制不落盘
      </div>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg border-2 border-dashed border-brand bg-brand/5 text-xs font-medium text-brand">
          松开鼠标以添加附件
        </div>
      )}
    </div>
  )
}
