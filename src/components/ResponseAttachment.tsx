import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  CircleAlert,
  Copy,
  Download,
  FileArchive,
  LoaderCircle,
  TriangleAlert,
  Image as ImageIcon,
} from 'lucide-react'
import type { AttachmentKind } from '../lib/format'
import { attachmentDataUrl, attachmentExtension, formatBytes } from '../lib/format'
import type { ResponseData, SavedFile } from '../types'
import { bridge } from '../lib/bridge'

interface ResponseAttachmentProps {
  response: ResponseData
  kind: AttachmentKind
  truncated: boolean
}

/** Renders binary responses: image preview, PDF embed, or an attachment card.
 *  All attachment types can be saved to disk or copied as base64. */
export function ResponseAttachment({ response, kind, truncated }: ResponseAttachmentProps) {
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<SavedFile | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)
  const [imageFailed, setImageFailed] = useState(false)
  const [showPreviewText, setShowPreviewText] = useState(false)

  useEffect(() => {
    setSaving(false)
    setSaved(null)
    setError(null)
    setCopied(false)
    setDimensions(null)
    setImageFailed(false)
    setShowPreviewText(false)
  }, [response])

  const dataUrl = useMemo(
    () => attachmentDataUrl(response, kind === 'pdf' ? 'application/pdf' : undefined),
    [response, kind]
  )
  const mimeLabel = response.mimeType || 'application/octet-stream'
  const fileLabel = response.fileName || 'download.bin'

  const save = async () => {
    if (saving || !response.binaryBase64) return
    setSaving(true)
    setError(null)
    try {
      // Pass an empty name when unknown so the backend derives download.<ext> from mimeType.
      const result = await bridge.saveResponseFile(
        response.binaryBase64,
        response.fileName || '',
        response.mimeType || ''
      )
      if (result) setSaved(result)
    } catch (err) {
      setError(typeof err === 'string' ? err : err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const copyBase64 = async () => {
    if (!response.binaryBase64) return
    try {
      await navigator.clipboard.writeText(response.binaryBase64)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('复制失败：当前环境不允许访问剪贴板')
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Attachment toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-subtle bg-[#faf9f5] px-4 py-2 text-[11px] text-mid">
        <span className="rounded border border-subtle bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
          {mimeLabel}
        </span>
        <span className="max-w-[280px] truncate font-mono text-[11px] text-ink" title={fileLabel}>
          {fileLabel}
        </span>
        <span>· {formatBytes(response.size)}</span>
        {kind === 'image' && dimensions && (
          <span>
            · {dimensions.width} × {dimensions.height}
          </span>
        )}
        {kind === 'pdf' && (
          <span className="text-[10px] text-mid/70">若预览未显示，可另存为后用本地阅读器打开</span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={save}
            disabled={saving || !response.binaryBase64}
            className="flex items-center gap-1.5 rounded-md bg-brand px-2.5 py-1 text-[11px] font-semibold text-white transition-all hover:bg-brand-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? (
              <LoaderCircle size={12} className="animate-spin" />
            ) : (
              <Download size={12} />
            )}
            {saving ? '保存中' : '另存为'}
          </button>
          <button
            type="button"
            onClick={copyBase64}
            title="复制 Base64 文本"
            className="flex items-center gap-1.5 rounded-md border border-subtle bg-white px-2.5 py-1 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
          >
            {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
            {copied ? '已复制' : '复制 Base64'}
          </button>
        </div>
      </div>

      {truncated && (
        <div className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[11px] text-amber-800">
          <TriangleAlert size={13} className="shrink-0" />
          文件超过 5 MB 上限，仅保留前 5 MB；当前预览与另存的文件不完整。
        </div>
      )}

      {error && (
        <div className="flex shrink-0 items-center gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-[11px] text-red-700">
          <CircleAlert size={13} className="shrink-0" />
          {error}
        </div>
      )}

      {saved && (
        <div className="flex shrink-0 items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-[11px] text-emerald-800">
          <Check size={13} className="shrink-0" />
          <span className="shrink-0">已保存（{formatBytes(saved.bytes)}）：</span>
          <span className="min-w-0 truncate font-mono" title={saved.path}>
            {saved.path}
          </span>
        </div>
      )}

      {kind === 'image' ? (
        <div
          className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4"
          style={{
            background:
              'repeating-conic-gradient(#f1efe7 0% 25%, #ffffff 0% 50%) 50% / 16px 16px',
          }}
        >
          {imageFailed ? (
            <div className="flex flex-col items-center gap-2 text-center text-xs text-mid">
              <ImageIcon size={22} strokeWidth={1.5} />
              <p>图片无法解码，可点击「另存为」保存后查看</p>
            </div>
          ) : (
            <img
              src={dataUrl}
              alt={fileLabel}
              onLoad={(e) =>
                setDimensions({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight,
                })
              }
              onError={() => setImageFailed(true)}
              className="max-h-full max-w-full object-contain shadow-[0_2px_16px_#1414131f]"
            />
          )}
        </div>
      ) : kind === 'pdf' ? (
        <iframe
          title={fileLabel}
          src={dataUrl}
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-xl border border-subtle bg-[#faf9f5] px-6 py-8 text-center">
            <div className="relative flex size-12 items-center justify-center rounded-xl border border-subtle bg-white text-mid">
              <FileArchive size={22} strokeWidth={1.6} />
              <span className="absolute -bottom-1.5 rounded bg-ink px-1 py-px font-mono text-[8px] font-bold tracking-wide text-white">
                {attachmentExtension(response.fileName, response.mimeType)}
              </span>
            </div>
            <div className="min-w-0">
              <p className="font-mono text-xs font-semibold text-ink break-all">{fileLabel}</p>
              <p className="mt-1 text-[11px] text-mid">
                {mimeLabel} · {formatBytes(response.size)}
              </p>
            </div>
            <p className="text-[11px] leading-relaxed text-mid/80">
              该响应是二进制文件，无法直接以文本显示。可另存到本地打开，或复制 Base64。
            </p>
            <button
              type="button"
              onClick={() => setShowPreviewText((v) => !v)}
              className="rounded-md border border-subtle bg-white px-2.5 py-1 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink"
            >
              {showPreviewText ? '隐藏' : '查看'}前 8 KB 文本预览
            </button>
          </div>
          {showPreviewText && (
            <pre className="mx-auto mt-4 max-w-3xl rounded-lg border border-subtle bg-white px-4 py-3 font-mono text-[11px] leading-relaxed text-mid whitespace-pre-wrap break-all">
              {response.textPreview || '（无可预览文本）'}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}
