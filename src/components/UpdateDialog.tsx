import { useState } from 'react'
import {
  ArrowDownToLine,
  CheckCircle2,
  AlertCircle,
  LoaderCircle,
  RefreshCw,
  Settings2,
  X,
  Sparkles,
} from 'lucide-react'
import { MarkdownView } from './MarkdownView'
import {
  cleanReleaseNotes,
  formatDownloadProgress,
  formatUpdateDate,
  type UpdateConfig,
  type UpdateInfo,
  type UpdateProgress,
} from '../lib/update'

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'uptodate'
  | 'error'
  | 'installed'

interface UpdateDialogProps {
  open: boolean
  currentVersion: string
  info: UpdateInfo | null
  status: UpdateStatus
  progress: UpdateProgress | null
  error: string
  settings: UpdateConfig
  onClose: () => void
  onCheck: () => void
  onInstall: () => void
  onSkip: () => void
  onSaveSettings: (next: UpdateConfig) => Promise<void>
  /** Render inline inside SettingsDialog without its own modal backdrop/header. */
  embedded?: boolean
}

/** Modal for inspecting release notes, downloading signed updates and configuring the feed. */
export function UpdateDialog({
  open,
  currentVersion,
  info,
  status,
  progress,
  error,
  settings,
  onClose,
  onCheck,
  onInstall,
  onSkip,
  onSaveSettings,
  embedded = false,
}: UpdateDialogProps) {
  const [showSettings, setShowSettings] = useState(false)
  const [draft, setDraft] = useState<UpdateConfig>(settings)
  const [saving, setSaving] = useState(false)
  const [savedHint, setSavedHint] = useState('')

  if (!open) return null

  const toggleSettings = () => {
    if (!showSettings) {
      setDraft(settings)
      setSavedHint('')
    }
    setShowSettings((v) => !v)
  }

  const save = async () => {
    setSaving(true)
    setSavedHint('')
    try {
      await onSaveSettings(draft)
      setSavedHint('更新设置已保存')
    } catch (e) {
      setSavedHint(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const busy = status === 'checking' || status === 'downloading'
  const notes = cleanReleaseNotes(info?.notes || '')

  return (
    <div
      className={embedded ? 'flex min-h-0 flex-1 flex-col' : 'fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/35 px-4 py-6 backdrop-blur-[2px]'}
      onMouseDown={(e) => {
        if (!embedded && e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        role="dialog"
        aria-label="检查更新"
        className={embedded ? 'flex min-h-0 flex-1 flex-col' : 'flex max-h-[85vh] w-full max-w-[480px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface shadow-[0_18px_60px_#14141326]'}
      >
        {embedded ? (
          <div className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-2">
            <span className="text-[11px] text-mid">
              当前版本 <span className="font-mono text-ink">v{currentVersion}</span>
            </span>
            <button
              onClick={toggleSettings}
              title="更新源与代理设置"
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink"
            >
              <Settings2 size={13} strokeWidth={1.8} /> 更新源与代理
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-4">
            <div className="flex items-center gap-2">
              <Sparkles size={16} strokeWidth={1.8} className="text-brand" />
              <h2 className="text-sm font-semibold text-ink">检查更新</h2>
              <span className="rounded bg-[#faf9f5] px-1.5 py-0.5 font-mono text-[10px] text-mid">
                当前 v{currentVersion}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={toggleSettings}
                title="更新源设置"
                aria-label="更新源设置"
                className="rounded-md p-1.5 text-mid transition-colors hover:bg-subtle hover:text-ink"
              >
                <Settings2 size={15} strokeWidth={1.8} />
              </button>
              <button
                onClick={onClose}
                disabled={busy}
                aria-label="关闭更新窗口"
                className="rounded-md p-1.5 text-mid transition-colors hover:bg-subtle hover:text-ink disabled:opacity-40"
              >
                <X size={15} strokeWidth={1.8} />
              </button>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {showSettings && (
            <div className="mb-4 rounded-xl border border-subtle bg-[#faf9f5] p-3.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
                <input
                  type="checkbox"
                  checked={draft.autoCheck}
                  onChange={(e) => setDraft({ ...draft, autoCheck: e.target.checked })}
                  className="accent-brand"
                />
                启动时自动检查更新
              </label>
              <div className="mt-3">
                <label className="block text-[11px] text-mid">自定义更新清单地址（latest.json）</label>
                <input
                  value={draft.endpoint}
                  onChange={(e) => setDraft({ ...draft, endpoint: e.target.value })}
                  placeholder="留空使用 GitHub Releases 官方更新源"
                  className="mt-1 w-full rounded-lg border border-subtle bg-white px-2.5 py-1.5 font-mono text-[11px] text-ink outline-none transition-colors focus:border-brand"
                />
                <p className="mt-1.5 text-[10px] text-mid/75">
                  更新包仍须通过内置公钥签名校验；修改更新源后重新检查即可生效。
                </p>
              </div>
              <div className="mt-3">
                <label className="block text-[11px] text-mid">更新代理（可选）</label>
                <input
                  value={draft.proxy}
                  onChange={(e) => setDraft({ ...draft, proxy: e.target.value })}
                  placeholder="例如 http://127.0.0.1:28280，留空使用系统代理"
                  className="mt-1 w-full rounded-lg border border-subtle bg-white px-2.5 py-1.5 font-mono text-[11px] text-ink outline-none transition-colors focus:border-brand"
                />
                <p className="mt-1.5 text-[10px] text-mid/75">
                  浏览器能下载而应用超时，通常是代理不一致；填写浏览器所用的 HTTP/HTTPS 代理后重新检查即可。
                </p>
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  onClick={() => void save()}
                  disabled={saving}
                  className="rounded-md bg-ink px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? '保存中…' : '保存设置'}
                </button>
                {savedHint && (
                  <span className={`text-[11px] ${savedHint === '更新设置已保存' ? 'text-emerald-700' : 'text-red-600'}`}>
                    {savedHint}
                  </span>
                )}
              </div>
            </div>
          )}

          {status === 'idle' && (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <RefreshCw size={22} strokeWidth={1.8} className="text-mid" />
              <div>
                <p className="text-sm font-medium text-ink">检查新版本</p>
                <p className="mt-1 text-[11px] text-mid">
                  当前版本 <span className="font-mono text-ink">v{currentVersion}</span>，点击下方按钮从 GitHub Releases 检查更新
                </p>
              </div>
              <button
                onClick={onCheck}
                className="flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                <RefreshCw size={13} strokeWidth={1.8} /> 检查更新
              </button>
            </div>
          )}

          {status === 'checking' && (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <LoaderCircle size={22} strokeWidth={1.8} className="animate-spin text-brand" />
              <p className="text-xs text-mid">正在连接更新服务器…</p>
            </div>
          )}

          {status === 'available' && info && (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  发现新版本 v{info.version}
                </span>
                {formatUpdateDate(info.date) && (
                  <span className="text-[11px] text-mid">发布于 {formatUpdateDate(info.date)}</span>
                )}
                {info.customEndpoint && (
                  <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-700">
                    自定义更新源
                  </span>
                )}
              </div>
              <div className="mt-3 rounded-xl border border-subtle bg-[#faf9f5] px-3.5 py-3 text-[12px] text-ink">
                <div className="mb-1.5 text-[11px] font-medium text-mid">更新说明</div>
                {notes ? (
                  <div className="text-[12px]">
                    <MarkdownView text={notes} />
                  </div>
                ) : (
                  <p className="text-mid">功能优化与问题修复</p>
                )}
              </div>
              <p className="mt-2.5 text-[10px] text-mid/75">
                升级包将经过 minisign 签名校验，下载完成后自动安装并重启应用。
              </p>
            </div>
          )}

          {status === 'downloading' && (
            <div className="py-5">
              <div className="flex items-center justify-between text-xs text-ink">
                <span className="flex items-center gap-1.5 font-medium">
                  <ArrowDownToLine size={14} strokeWidth={1.8} className="text-brand" />
                  正在下载 v{info?.version || ''} 升级包
                </span>
                <span className="font-mono text-[11px] text-mid">
                  {progress ? formatDownloadProgress(progress) : '连接中…'}
                </span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-subtle">
                <div
                  className="h-full rounded-full bg-brand transition-all duration-200"
                  style={{ width: `${progress?.percent ?? 4}%` }}
                />
              </div>
              <p className="mt-3 text-[11px] text-mid">下载并验签后会自动安装，请勿关闭应用。</p>
            </div>
          )}

          {status === 'uptodate' && (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <CheckCircle2 size={24} strokeWidth={1.8} className="text-emerald-600" />
              <p className="text-sm font-medium text-ink">当前已是最新版本</p>
              <p className="font-mono text-[11px] text-mid">v{currentVersion}</p>
            </div>
          )}

          {status === 'installed' && (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <CheckCircle2 size={24} strokeWidth={1.8} className="text-emerald-600" />
              <p className="text-sm font-medium text-ink">安装程序已启动</p>
              <p className="text-[11px] text-mid">应用即将重启以完成升级</p>
            </div>
          )}

          {status === 'error' && (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <AlertCircle size={24} strokeWidth={1.8} className="text-red-600" />
              <p className="text-sm font-medium text-ink">检查更新失败</p>
              <p className="max-w-[360px] break-words text-[11px] text-red-700">{error}</p>
              <button
                onClick={onCheck}
                className="mt-2 flex items-center gap-1.5 rounded-lg border border-subtle px-3 py-1.5 text-xs text-ink transition-colors hover:bg-subtle"
              >
                <RefreshCw size={13} strokeWidth={1.8} /> 重新检查
              </button>
            </div>
          )}
        </div>

        {status === 'available' && info && (
          <div className="flex shrink-0 items-center gap-2 border-t border-subtle px-5 py-3">
            <button
              onClick={onSkip}
              className="rounded-lg px-2.5 py-2 text-xs text-mid transition-colors hover:bg-subtle hover:text-ink"
            >
              跳过此版本
            </button>
            <button
              onClick={onClose}
              className="rounded-lg px-2.5 py-2 text-xs text-mid transition-colors hover:bg-subtle hover:text-ink"
            >
              稍后再说
            </button>
            <button
              onClick={onInstall}
              aria-label="立即升级"
              className="ml-auto flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-all hover:bg-brand-hover active:scale-[0.98]"
            >
              <ArrowDownToLine size={14} strokeWidth={2} /> 立即升级
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
