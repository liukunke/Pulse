import { useEffect, useState } from 'react'
import { X, Sparkles, Eye, EyeOff, PlugZap, Check, AlertTriangle, Loader2 } from 'lucide-react'
import { bridge } from '../lib/bridge'
import type { AiConfig } from '../types'

interface AiConfigDialogProps {
  open: boolean
  config: AiConfig
  onClose: () => void
  onSave: (config: AiConfig) => void
  /** Render inline inside SettingsDialog without its own modal backdrop/header. */
  embedded?: boolean
}

const PRESETS = [
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { label: 'Ollama 本地', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
]

export function AiConfigDialog({ open, config, onClose, onSave, embedded = false }: AiConfigDialogProps) {
  const [draft, setDraft] = useState<AiConfig>(config)
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (open) {
      setDraft(config)
      setFeedback(null)
      setShowKey(false)
    }
  }, [open, config])

  if (!open) return null

  const patch = (p: Partial<AiConfig>) => {
    setDraft((prev) => ({ ...prev, ...p }))
    setFeedback(null)
  }

  const test = async () => {
    setTesting(true)
    setFeedback(null)
    try {
      const reply = await bridge.testAiConfig(draft)
      setFeedback({ ok: true, text: `连接成功：${reply.slice(0, 80) || '模型已响应'}` })
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const save = async () => {
    setSaving(true)
    setFeedback(null)
    try {
      await bridge.saveAiConfig(draft)
      const saved = { ...draft, baseUrl: draft.baseUrl.trim(), apiKey: draft.apiKey.trim(), model: draft.model.trim() }
      onSave(saved)
      onClose()
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={embedded ? 'min-h-0 flex-1 overflow-y-auto' : 'fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]'}>
      <div className={embedded ? '' : 'max-h-[90vh] w-[540px] overflow-y-auto rounded-2xl border border-subtle bg-surface p-5 shadow-2xl'}>
        {!embedded && (
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-brand" />
              <h2 className="text-sm font-semibold text-ink">AI 分析模型配置（OpenAPI 兼容）</h2>
            </div>
            <button onClick={onClose} className="rounded p-1 text-mid hover:bg-subtle">
              <X size={15} />
            </button>
          </div>
        )}

        <p className="mb-4 rounded-lg border border-subtle bg-[#faf9f5] px-3 py-2 text-[11px] leading-relaxed text-mid">
          支持任何提供 <span className="font-mono text-ink">/chat/completions</span> 的 OpenAPI 兼容服务。
          API Key 仅保存在本机配置文件，只发送给下方所填的服务地址，用于生成压测 AI 分析报告。
        </p>

        <div className="mb-4">
          <div className="mb-1.5 text-[11px] font-medium text-mid">快捷预设</div>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                onClick={() => patch({ baseUrl: preset.baseUrl, model: preset.model })}
                className={`rounded-md border px-2.5 py-1 text-[11px] transition-colors ${
                  draft.baseUrl.trim() === preset.baseUrl
                    ? 'border-brand/60 bg-brand/10 font-medium text-brand'
                    : 'border-subtle bg-[#faf9f5] text-mid hover:border-brand/40 hover:text-ink'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3.5">
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-medium text-mid">Base URL</span>
            <input
              value={draft.baseUrl}
              onChange={(e) => patch({ baseUrl: e.target.value })}
              placeholder="https://api.openai.com/v1"
              spellCheck={false}
              className="w-full rounded-lg border border-subtle px-3 py-2 font-mono text-xs text-ink placeholder:text-mid/50 focus:border-brand/60 focus:shadow-[0_0_0_3px_#d9775715]"
            />
            <span className="mt-1 block text-[10px] text-mid/70">
              自动拼接 /chat/completions；若已填写完整地址则直接使用
            </span>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[11px] font-medium text-mid">API Key</span>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => patch({ apiKey: e.target.value })}
                placeholder="sk-...（本地模型可留空）"
                spellCheck={false}
                className="w-full rounded-lg border border-subtle px-3 py-2 pr-9 font-mono text-xs text-ink placeholder:text-mid/50 focus:border-brand/60 focus:shadow-[0_0_0_3px_#d9775715]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                title={showKey ? '隐藏密钥' : '显示密钥'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-mid hover:text-ink"
              >
                {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </div>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[11px] font-medium text-mid">模型名称</span>
            <input
              value={draft.model}
              onChange={(e) => patch({ model: e.target.value })}
              placeholder="gpt-4o-mini / deepseek-chat / qwen-plus"
              spellCheck={false}
              className="w-full rounded-lg border border-subtle px-3 py-2 font-mono text-xs text-ink placeholder:text-mid/50 focus:border-brand/60"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-mid">温度（0–2）</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={draft.temperature}
                onChange={(e) => patch({ temperature: Number(e.target.value) })}
                className="w-full rounded-lg border border-subtle px-3 py-2 font-mono text-xs text-ink focus:border-brand/60"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-medium text-mid">最大输出 Token</span>
              <input
                type="number"
                min={100}
                max={16000}
                step={100}
                value={draft.maxTokens}
                onChange={(e) => patch({ maxTokens: Number(e.target.value) })}
                className="w-full rounded-lg border border-subtle px-3 py-2 font-mono text-xs text-ink focus:border-brand/60"
              />
            </label>
          </div>
        </div>

        {feedback && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
              feedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {feedback.ok ? <Check size={13} className="mt-0.5 shrink-0" /> : <AlertTriangle size={13} className="mt-0.5 shrink-0" />}
            <span className="break-all">{feedback.text}</span>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-2">
          <button
            onClick={test}
            disabled={testing || saving}
            className="flex items-center gap-1.5 rounded-lg border border-subtle bg-[#faf9f5] px-3 py-2 text-xs font-medium text-ink hover:bg-subtle disabled:opacity-50"
          >
            {testing ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />}
            测试连接
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-subtle px-4 py-2 text-xs text-mid hover:bg-subtle"
            >
              取消
            </button>
            <button
              onClick={save}
              disabled={saving || testing}
              className="flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover active:scale-[0.97] disabled:opacity-50"
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              保存配置
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
