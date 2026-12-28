import type { CSSProperties } from 'react'
import type { ResponseData } from '../types'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

export function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

/** Rendering guardrails: never hand unbounded text to the DOM. */
export const MAX_RENDER_CHARS = 200_000
export const MAX_TOKENS = 20_000

/** Try to pretty-print a response body as JSON; fall back to the original text. */
export function prettyBody(response: ResponseData): string {
  if (!response.body) return ''

  // Slice before any expensive JSON parsing so a huge body can never block
  // the renderer. The main process already caps at 5 MB; this is a second,
  // independent guard at the DOM boundary.
  const source = response.body.length > MAX_RENDER_CHARS
    ? response.body.slice(0, MAX_RENDER_CHARS)
    : response.body

  const contentType = Object.entries(response.headers || {}).find(
    ([key]) => key.toLowerCase() === 'content-type'
  )?.[1] || ''

  const isJson = contentType.includes('json') || /^[\[{]/.test(source.trim())
  if (!isJson) return source

  try {
    return JSON.stringify(JSON.parse(source), null, 2)
  } catch {
    return source
  }
}

export function isBodyTruncated(response: ResponseData): boolean {
  return Boolean(response.truncated) || response.body.length > MAX_RENDER_CHARS
}

/** Pretty-print a JSON text payload (SSE data, WebSocket message); null if not JSON. */
export function tryPrettyJson(source: string): string | null {
  const trimmed = source.trim()
  if (!trimmed || trimmed.length > MAX_RENDER_CHARS) return null
  if (!/^[\[{]/.test(trimmed)) return null
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return null
  }
}

/** Minimal JSON syntax highlighting that returns safe React-ready segments. */
export type JsonSegment = { text: string; kind: 'key' | 'string' | 'number' | 'boolean' | 'punct' | 'plain' }

export function tokenizeJson(source: string): JsonSegment[] {
  const segments: JsonSegment[] = []
  const regex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(source)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: source.slice(lastIndex, match.index), kind: 'plain' })
    }
    if (match[1]) {
      segments.push({ text: match[1], kind: match[2] ? 'key' : 'string' })
      if (match[2]) segments.push({ text: match[2], kind: 'punct' })
    } else if (match[3]) {
      segments.push({ text: match[3], kind: 'boolean' })
    } else if (match[4]) {
      segments.push({ text: match[4], kind: 'number' })
    }
    lastIndex = regex.lastIndex

    // Once we hit the token ceiling, append the rest as plain text (one node)
    // instead of generating hundreds of thousands of DOM nodes.
    if (segments.length >= MAX_TOKENS) {
      if (lastIndex < source.length) {
        segments.push({ text: source.slice(lastIndex), kind: 'plain' })
      }
      break
    }
  }
  if (lastIndex < source.length && segments.length < MAX_TOKENS) {
    segments.push({ text: source.slice(lastIndex), kind: 'plain' })
  }
  return segments
}

export function statusColor(status: number): string {
  if (status >= 200 && status < 300) return 'text-emerald-700 bg-emerald-50 border-emerald-200'
  if (status >= 300 && status < 400) return 'text-sky-700 bg-sky-50 border-sky-200'
  if (status >= 400 && status < 500) return 'text-amber-800 bg-amber-50 border-amber-200'
  if (status >= 500) return 'text-red-700 bg-red-50 border-red-200'
  return 'text-stone-600 bg-stone-100 border-stone-200'
}

/** Shared method palette for sidebar tags, tab dots, the method selector and reports.
 *  tag / dot / text always come from the same hue for every HTTP method. */
const METHOD_TONE: Record<string, { tag: string; dot: string; text: string }> = {
  GET: { tag: 'text-emerald-700 bg-emerald-50', dot: 'bg-emerald-600', text: 'text-emerald-700' },
  POST: { tag: 'text-amber-800 bg-amber-50', dot: 'bg-amber-600', text: 'text-amber-800' },
  PUT: { tag: 'text-blue-700 bg-blue-50', dot: 'bg-blue-600', text: 'text-blue-700' },
  PATCH: { tag: 'text-violet-700 bg-violet-50', dot: 'bg-violet-600', text: 'text-violet-700' },
  DELETE: { tag: 'text-red-700 bg-red-50', dot: 'bg-red-600', text: 'text-red-700' },
  HEAD: { tag: 'text-sky-700 bg-sky-50', dot: 'bg-sky-600', text: 'text-sky-700' },
  OPTIONS: { tag: 'text-stone-600 bg-stone-100', dot: 'bg-stone-500', text: 'text-stone-600' },
}

export const methodTone = (method: string) =>
  METHOD_TONE[method] || {
    tag: 'text-stone-600 bg-stone-100',
    dot: 'bg-stone-500',
    text: 'text-stone-600',
  }

/** Position a fixed dropdown near its anchor while keeping it inside the viewport. */
export const floatingMenuStyle = (
  rect: { left: number; top: number; bottom: number },
  width = 320,
  maxHeight = 248
): CSSProperties => {
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 12))
  const below = rect.bottom + 4
  const fitsBelow = below + maxHeight <= window.innerHeight
  const top = fitsBelow ? below : Math.max(8, rect.top - maxHeight - 4)
  return { position: 'fixed', left, top, width, maxHeight }
}

/** Read Content-Type from response headers case-insensitively. */
export function headerContentType(headers: Record<string, string> | undefined): string {
  const entry = Object.entries(headers || {}).find(
    ([key]) => key.toLowerCase() === 'content-type'
  )
  return (entry?.[1] || '').split(';')[0].trim().toLowerCase()
}

export type ResponseKind = 'empty' | 'text' | 'image' | 'pdf' | 'binary'
export type AttachmentKind = 'image' | 'pdf' | 'binary'

/** Decide how a response body should be rendered. Records without the binary
 *  fields (e.g. older cached responses) fall back to the original text view. */
export function responseKind(response: ResponseData): ResponseKind {
  if (!response.isBinary) {
    return response.body ? 'text' : 'empty'
  }
  const mime = (response.mimeType || headerContentType(response.headers)).toLowerCase()
  if (mime.startsWith('image/') && mime !== 'image/svg+xml') return 'image'
  if (mime === 'application/pdf') return 'pdf'
  return 'binary'
}

/** Build a data: URL for an attachment payload. The MIME type is restricted to
 *  safe token characters and can be forced (e.g. application/pdf for previews). */
export function attachmentDataUrl(response: ResponseData, mimeOverride?: string): string {
  const raw = mimeOverride || response.mimeType || headerContentType(response.headers)
  const safe =
    raw
      .split(';')[0]
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9.+\-/]/g, '') || 'application/octet-stream'
  return `data:${safe};base64,${response.binaryBase64 || ''}`
}

/** Short uppercase badge label for a binary attachment card. */
export function attachmentExtension(fileName: string, mimeType: string): string {
  const base = (fileName || '').split(/[\\/]/).pop() || ''
  const dot = base.lastIndexOf('.')
  if (dot > 0 && base.length - dot - 1 > 0 && base.length - dot - 1 <= 6) {
    return base.slice(dot + 1).toUpperCase()
  }
  const byMime: Record<string, string> = {
    'application/pdf': 'PDF',
    'application/zip': 'ZIP',
    'application/gzip': 'GZ',
    'application/x-tar': 'TAR',
    'application/msword': 'DOC',
    'application/vnd.ms-excel': 'XLS',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
    'audio/mpeg': 'MP3',
    'video/mp4': 'MP4',
  }
  return byMime[(mimeType || '').toLowerCase()] || 'FILE'
}
