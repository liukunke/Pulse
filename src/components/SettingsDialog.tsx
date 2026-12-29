import { RefreshCw, Settings, Sparkles, X } from 'lucide-react'
import { AiConfigDialog } from './AiConfigDialog'
import { UpdateDialog, type UpdateStatus } from './UpdateDialog'
import type { AiConfig } from '../types'
import type { UpdateConfig, UpdateInfo, UpdateProgress } from '../lib/update'

export type SettingsTab = 'ai' | 'update'

interface SettingsDialogProps {
  open: boolean
  tab: SettingsTab
  onTabChange: (tab: SettingsTab) => void
  onClose: () => void
  aiConfig: AiConfig
  onSaveAiConfig: (config: AiConfig) => void
  aiConfigured: boolean
  currentVersion: string
  updateInfo: UpdateInfo | null
  updateStatus: UpdateStatus
  updateProgress: UpdateProgress | null
  updateError: string
  updateSettings: UpdateConfig
  updateAvailable: boolean
  onCheckUpdate: () => void
  onInstallUpdate: () => void
  onSkipUpdate: () => void
  onSaveUpdateSettings: (next: UpdateConfig) => Promise<void>
}

/** Unified settings modal: AI model configuration and version update checks. */
export function SettingsDialog({
  open,
  tab,
  onTabChange,
  onClose,
  aiConfig,
  onSaveAiConfig,
  aiConfigured,
  currentVersion,
  updateInfo,
  updateStatus,
  updateProgress,
  updateError,
  updateSettings,
  updateAvailable,
  onCheckUpdate,
  onInstallUpdate,
  onSkipUpdate,
  onSaveUpdateSettings,
}: SettingsDialogProps) {
  if (!open) return null

  const busy = updateStatus === 'checking' || updateStatus === 'downloading'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/35 px-4 py-6 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        role="dialog"
        aria-label="设置"
        className="flex max-h-[88vh] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface shadow-[0_18px_60px_#14141326]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-subtle px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings size={16} strokeWidth={1.8} className="text-brand" />
            <h2 className="text-sm font-semibold text-ink">设置</h2>
          </div>
          <button
            onClick={onClose}
            disabled={busy}
            aria-label="关闭设置"
            className="rounded-md p-1.5 text-mid transition-colors hover:bg-subtle hover:text-ink disabled:opacity-40"
          >
            <X size={15} strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex shrink-0 gap-1 border-b border-subtle bg-[#faf9f5] px-4 py-2">
          <button
            onClick={() => onTabChange('ai')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-medium transition-colors ${
              tab === 'ai' ? 'bg-white text-ink shadow-sm' : 'text-mid hover:bg-white/60 hover:text-ink'
            }`}
          >
            <Sparkles size={13} strokeWidth={1.8} />
            AI 模型配置
            {aiConfigured && <span className="size-1.5 rounded-full bg-emerald-500" title="已配置模型" />}
          </button>
          <button
            onClick={() => onTabChange('update')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-medium transition-colors ${
              tab === 'update' ? 'bg-white text-ink shadow-sm' : 'text-mid hover:bg-white/60 hover:text-ink'
            }`}
          >
            <RefreshCw size={13} strokeWidth={1.8} />
            检查版本更新
            {updateAvailable && <span className="size-1.5 rounded-full bg-emerald-500" title="发现新版本" />}
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
          {tab === 'ai' ? (
            <AiConfigDialog
              embedded
              open
              config={aiConfig}
              onClose={onClose}
              onSave={onSaveAiConfig}
            />
          ) : (
            <UpdateDialog
              embedded
              open
              currentVersion={currentVersion}
              info={updateInfo}
              status={updateStatus}
              progress={updateProgress}
              error={updateError}
              settings={updateSettings}
              onClose={onClose}
              onCheck={onCheckUpdate}
              onInstall={onInstallUpdate}
              onSkip={onSkipUpdate}
              onSaveSettings={onSaveUpdateSettings}
            />
          )}
        </div>
      </div>
    </div>
  )
}
