/** Update configuration, release metadata and deterministic helpers for in-app upgrades. */

export const UPDATE_PROGRESS_EVENT = 'update-progress'

export interface UpdateConfig {
  autoCheck: boolean
  /** Empty means the built-in GitHub Releases endpoint from tauri.conf.json. */
  endpoint: string
  /** Optional HTTP/HTTPS proxy for update requests; empty uses system proxy settings. */
  proxy: string
  skippedVersion: string
}

export interface UpdateInfo {
  currentVersion: string
  version: string
  date?: string | null
  notes: string
  downloadUrl: string
  customEndpoint: boolean
}

export interface UpdateProgress {
  downloaded: number
  total?: number | null
  percent?: number | null
}

export const defaultUpdateConfig = (): UpdateConfig => ({
  autoCheck: true,
  endpoint: '',
  proxy: '',
  skippedVersion: '',
})

/** Compare two semver-like versions; leading `v` and differing segment counts are tolerated. */
export function compareVersions(left: string, right: string): number {
  const parse = (raw: string) =>
    raw
      .trim()
      .replace(/^[vV]/, '')
      .split(/[.+-]/)
      .filter(Boolean)
      .map((part) => (/^\d+$/.test(part) ? Number(part) : part))
  const a = parse(left)
  const b = parse(right)
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x > y ? 1 : -1
    if (typeof x === 'number') return 1
    if (typeof y === 'number') return -1
    return String(x) > String(y) ? 1 : -1
  }
  return 0
}

export function isNewerVersion(current: string, remote: string): boolean {
  return compareVersions(remote, current) > 0
}

export function isUpdateSkipped(config: UpdateConfig, version: string): boolean {
  return Boolean(config.skippedVersion) && config.skippedVersion.trim() === version.trim()
}

/** Format an RFC 3339 publish date in Chinese local style; keeps original text on failure. */
export function formatUpdateDate(iso?: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatDownloadProgress(progress: UpdateProgress): string {
  const got = formatBytesShort(Math.max(0, progress.downloaded))
  if (progress.total && progress.total > 0) {
    const percent = Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
    return `${got} / ${formatBytesShort(progress.total)} · ${percent}%`
  }
  return `已下载 ${got}`
}

/** Collapse excess blank lines in release notes while preserving Markdown structure. */
export function cleanReleaseNotes(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
