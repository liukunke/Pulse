import { useMemo, useState } from 'react'
import {
  Activity,
  Plus,
  Trash2,
  Play,
  Square,
  Copy,
  Download,
  Check,
  ChevronDown,
  Layers,
  X,
  AlertTriangle,
  Sparkles,
  Settings2,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { bridge } from '../lib/bridge'
import { buildLoadTestMarkdown, fmtDuration, fmtMs, fmtPct, fmtQps, fmtSize } from '../lib/markdown'
import { methodTone } from '../lib/format'
import { MarkdownView } from './MarkdownView'
import {
  METHODS,
  initialRequest,
  normalizeConfig,
  uid,
  type AiConfig,
  type Collection,
  type HttpMethod,
  type LoadTestReport,
  type LoadTestTarget,
  type RequestTabState,
} from '../types'

interface LoadTestPanelProps {
  collections: Collection[]
  tabs: RequestTabState[]
  aiConfig: AiConfig
  onOpenAiConfig: () => void
  onClose: () => void
}

const blankTarget = (index: number): LoadTestTarget => ({
  id: uid(),
  name: `API ${index}`,
  config: { ...initialRequest(), url: '' },
})

export function LoadTestPanel({
  collections,
  tabs,
  aiConfig,
  onOpenAiConfig,
  onClose,
}: LoadTestPanelProps) {
  const [targets, setTargets] = useState<LoadTestTarget[]>([])
  const [concurrency, setConcurrency] = useState(10)
  const [iterations, setIterations] = useState(20)
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState<LoadTestReport | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [selectedSaved, setSelectedSaved] = useState('')
  const [aiAnalysis, setAiAnalysis] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiCopied, setAiCopied] = useState(false)

  const savedOptions = useMemo(
    () =>
      collections.map((c) => ({
        id: c.id,
        name: c.name,
        requests: c.requests,
      })),
    [collections]
  )

  const markdown = useMemo(() => (report ? buildLoadTestMarkdown(report) : ''), [report])

  const updateTarget = (id: string, patch: Partial<LoadTestTarget>) =>
    setTargets((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))

  const updateConfig = (id: string, patch: Partial<LoadTestTarget['config']>) =>
    setTargets((prev) =>
      prev.map((t) => (t.id === id ? { ...t, config: { ...t.config, ...patch } } : t))
    )

  const addSaved = (key: string) => {
    setSelectedSaved('')
    if (!key) return
    const [collectionId, requestId] = key.split('::')
    const req = collections
      .find((c) => c.id === collectionId)
      ?.requests.find((r) => r.id === requestId)
    if (!req) return
    setTargets((prev) => [
      ...prev,
      { id: uid(), name: req.name, config: normalizeConfig(req.config) },
    ])
    setReport(null)
  }

  const addBlank = () => {
    setTargets((prev) => [...prev, blankTarget(prev.length + 1)])
    setReport(null)
  }

  const addOpenTabs = () => {
    const usable = tabs.filter((t) => t.config.url.trim())
    if (!usable.length) return
    setTargets((prev) => [
      ...prev,
      ...usable.map((t) => ({ id: uid(), name: t.name, config: normalizeConfig(t.config) })),
    ])
    setReport(null)
  }

  const removeTarget = (id: string) => {
    setTargets((prev) => prev.filter((t) => t.id !== id))
    setReport(null)
  }

  const start = async () => {
    if (!targets.length || running) return
    const invalid = targets.find((t) => !t.config.url.trim())
    if (invalid) {
      setError(`API「${invalid.name}」缺少 URL`)
      return
    }
    setRunning(true)
    setError('')
    setReport(null)
    setCopied(false)
    setAiAnalysis('')
    setAiError('')
    try {
      const result = await bridge.runLoadTest({
        targets,
        concurrency: Math.max(1, Math.min(100, Number(concurrency) || 1)),
        iterationsPerTarget: Math.max(1, Math.min(500, Number(iterations) || 1)),
      })
      setReport(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(false)
    }
  }

  const cancel = async () => {
    try {
      await bridge.cancelLoadTest()
    } catch {
      // ignore
    }
  }

  const copyText = async (text: string, onDone: (flag: boolean) => void) => {
    if (!text) return
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const el = document.createElement('textarea')
        el.value = text
        el.style.position = 'fixed'
        el.style.opacity = '0'
        document.body.appendChild(el)
        el.select()
        document.execCommand('copy')
        document.body.removeChild(el)
      }
      onDone(true)
      setTimeout(() => onDone(false), 1800)
    } catch (err) {
      setError(`复制失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const copyMarkdown = () => copyText(markdown, setCopied)
  const copyAiAnalysis = () => copyText(aiAnalysis, setAiCopied)

  const downloadMarkdown = (text: string, prefix: string) => {
    if (!text) return
    const d = new Date()
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${prefix}-${stamp}.md`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const exportMarkdown = () => downloadMarkdown(markdown, 'pulse-loadtest-report')
  const exportAiAnalysis = () => downloadMarkdown(aiAnalysis, 'pulse-loadtest-ai-analysis')

  const analyze = async () => {
    if (!report || aiLoading) return
    const base = aiConfig.baseUrl.trim()
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(base)
    if (!aiConfig.apiKey.trim() && !isLocal) {
      setAiError('请先配置 OpenAPI 模型的 API Key，或选择本地模型服务')
      onOpenAiConfig()
      return
    }
    setAiLoading(true)
    setAiError('')
    setAiAnalysis('')
    try {
      const analysis = await bridge.generateAiReport(aiConfig, report)
      setAiAnalysis(analysis)
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err))
    } finally {
      setAiLoading(false)
    }
  }

  const totalJobs = targets.length * Math.max(1, Number(iterations) || 1)
  const successRate = report?.totalRequests ? (report.totalSuccess / report.totalRequests) * 100 : 0

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-subtle bg-[#f4f3ee] px-4">
        <Activity size={15} className="text-brand" />
        <span className="text-[13px] font-semibold text-ink">压力测试</span>
        <span className="text-[11px] text-mid">多 API 并发压测与报告</span>
        <button
          onClick={onOpenAiConfig}
          title="配置 OpenAPI 兼容大模型"
          className="ml-auto flex items-center gap-1 rounded-md border border-subtle bg-surface px-2.5 py-1 text-[11px] text-mid transition-colors hover:border-brand/40 hover:text-ink"
        >
          <Settings2 size={12} /> AI 配置
          {aiConfig.apiKey.trim() && <span className="size-1.5 rounded-full bg-emerald-500" />}
        </button>
        <button
          onClick={onClose}
          title="关闭压测视图"
          className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink"
        >
          <X size={13} /> 返回
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex max-w-[1160px] flex-col gap-5">
          {/* Config card */}
          <section className="rounded-xl border border-subtle bg-surface p-4 shadow-[0_1px_6px_#14141306]">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-ink">压测目标</h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <select
                    value={selectedSaved}
                    onChange={(e) => addSaved(e.target.value)}
                    disabled={running}
                    className="appearance-none rounded-lg border border-subtle bg-[#faf9f5] py-1.5 pl-2.5 pr-7 text-[11px] text-ink hover:border-brand/40 disabled:opacity-50"
                  >
                    <option value="">从已保存请求添加…</option>
                    {savedOptions.map((c) => (
                      <optgroup key={c.id} label={c.name}>
                        {c.requests.map((r) => (
                          <option key={r.id} value={`${c.id}::${r.id}`}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <ChevronDown size={12} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-mid" />
                </div>
                {tabs.some((t) => t.config.url.trim()) && (
                  <button
                    onClick={addOpenTabs}
                    disabled={running}
                    className="flex items-center gap-1 rounded-lg border border-subtle bg-[#faf9f5] px-2.5 py-1.5 text-[11px] text-mid hover:bg-subtle hover:text-ink disabled:opacity-50"
                  >
                    <Layers size={12} /> 添加已打开标签
                  </button>
                )}
                <button
                  onClick={addBlank}
                  disabled={running || targets.length >= 20}
                  className="flex items-center gap-1 rounded-lg border border-subtle bg-[#faf9f5] px-2.5 py-1.5 text-[11px] text-mid hover:bg-subtle hover:text-ink disabled:opacity-50"
                >
                  <Plus size={12} /> 空白 API
                </button>
              </div>
            </div>

            {targets.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-subtle bg-[#faf9f5] py-8 text-center">
                <Activity size={22} strokeWidth={1.5} className="mb-2 text-mid/50" />
                <p className="text-xs font-medium text-mid">还没有压测目标</p>
                <p className="mt-1 text-[11px] text-mid/70">
                  从「已保存请求」选择多个 API，或添加空白 API 自定义地址
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {targets.map((t, index) => (
                  <div
                    key={t.id}
                    className="flex items-center gap-2 rounded-lg border border-subtle bg-[#faf9f5] px-2.5 py-2"
                  >
                    <span className="w-5 shrink-0 text-center font-mono text-[10px] text-mid/70">
                      {index + 1}
                    </span>
                    <input
                      value={t.name}
                      onChange={(e) => updateTarget(t.id, { name: e.target.value })}
                      disabled={running}
                      placeholder="接口名称"
                      className="w-[160px] shrink-0 rounded-md border border-subtle bg-white px-2 py-1 text-[11px] font-medium text-ink focus:border-brand/60"
                    />
                    <select
                      value={t.config.method}
                      onChange={(e) => updateConfig(t.id, { method: e.target.value as HttpMethod })}
                      disabled={running}
                      className={`shrink-0 rounded-md border border-subtle bg-white px-2 py-1 font-mono text-[11px] font-bold ${methodTone(t.config.method).text}`}
                    >
                      {METHODS.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                    <input
                      value={t.config.url}
                      onChange={(e) => updateConfig(t.id, { url: e.target.value })}
                      disabled={running}
                      placeholder="https://api.example.com/endpoint"
                      spellCheck={false}
                      className="min-w-0 flex-1 rounded-md border border-subtle bg-white px-2 py-1 font-mono text-[11px] text-ink placeholder:text-mid/40 focus:border-brand/60"
                    />
                    <button
                      onClick={() => removeTarget(t.id)}
                      disabled={running}
                      title="移除该目标"
                      className="shrink-0 rounded-md p-1.5 text-mid hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-subtle pt-4">
              <label className="flex flex-col gap-1 text-[11px] text-mid">
                并发数（1–100）
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={concurrency}
                  disabled={running}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  className="w-28 rounded-lg border border-subtle bg-[#faf9f5] px-2.5 py-1.5 font-mono text-xs text-ink focus:border-brand/60"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-mid">
                每接口请求数（1–500）
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={iterations}
                  disabled={running}
                  onChange={(e) => setIterations(Number(e.target.value))}
                  className="w-36 rounded-lg border border-subtle bg-[#faf9f5] px-2.5 py-1.5 font-mono text-xs text-ink focus:border-brand/60"
                />
              </label>
              <div className="ml-auto flex items-center gap-3">
                <span className="font-mono text-[11px] text-mid/70">
                  预计 {targets.length} 个 API × {iterations || 0} 次 = {totalJobs} 请求
                </span>
                {running ? (
                  <button
                    onClick={cancel}
                    className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <Square size={12} fill="currentColor" /> 取消压测
                  </button>
                ) : (
                  <button
                    onClick={start}
                    disabled={!targets.length}
                    className="flex items-center gap-1.5 rounded-lg bg-brand px-5 py-2 text-xs font-semibold text-white transition-all hover:bg-brand-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Play size={13} fill="currentColor" /> 开始压测
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
                <AlertTriangle size={13} /> {error}
              </div>
            )}
            {running && (
              <div className="mt-3 flex items-center gap-2 text-[11px] text-mid">
                <span className="sending-dot size-2 rounded-full bg-brand" />
                正在以 {concurrency} 并发执行 {totalJobs} 次请求，请稍候…
              </div>
            )}
          </section>

          {/* Report */}
          {report && (
            <section className="rounded-xl border border-subtle bg-surface p-4 shadow-[0_1px_6px_#14141306]">
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-semibold text-ink">压测报告</h2>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    report.cancelled
                      ? 'bg-amber-50 text-amber-700'
                      : report.totalFailed === 0
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-red-50 text-red-700'
                  }`}
                >
                  {report.cancelled ? '已取消' : report.totalFailed === 0 ? '全部成功' : '存在失败'}
                </span>
                <span className="text-[11px] text-mid/70">
                  {fmtDuration(report.elapsedMs)} · 并发 {report.concurrency} · 每接口 {report.iterationsPerTarget} 次
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    onClick={analyze}
                    disabled={aiLoading}
                    title="使用已配置的 OpenAPI 大模型生成分析报告"
                    className="flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-hover active:scale-[0.98] disabled:opacity-60"
                  >
                    {aiLoading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    {aiLoading ? '正在生成 AI 分析…' : aiAnalysis ? '重新生成 AI 分析' : 'AI 分析报告'}
                  </button>
                  <button
                    onClick={copyMarkdown}
                    className="flex items-center gap-1.5 rounded-lg border border-subtle bg-[#faf9f5] px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-subtle"
                  >
                    {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                    {copied ? '已复制' : '复制 Markdown'}
                  </button>
                  <button
                    onClick={exportMarkdown}
                    className="flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[11px] font-medium text-white hover:bg-ink/90"
                  >
                    <Download size={12} /> 导出 .md
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <Stat label="总请求" value={String(report.totalRequests)} />
                <Stat label="成功率" value={`${fmtPct(successRate)}%`} tone={report.totalFailed ? 'bad' : 'good'} />
                <Stat label="错误率" value={`${fmtPct(report.errorRate)}%`} tone={report.totalFailed ? 'bad' : 'good'} />
                <Stat label="吞吐量" value={`${fmtQps(report.qps)} req/s`} />
                <Stat label="平均延迟" value={`${fmtMs(report.latency.avgMs)} ms`} />
                <Stat label="P95 延迟" value={`${fmtMs(report.latency.p95Ms)} ms`} />
              </div>

              <div className="mt-4 overflow-x-auto rounded-lg border border-subtle">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="bg-[#f4f3ee] text-mid">
                    <tr>
                      {['接口', '方法', '总数', '成功', '失败', '错误率', 'QPS', '平均', 'P50', 'P95', 'P99', '最大', '平均响应'].map((h) => (
                        <th key={h} className="whitespace-nowrap px-2.5 py-2 font-medium">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.targets.map((t) => {
                      const l = t.latency
                      return (
                        <tr key={t.id} className="border-t border-subtle hover:bg-[#faf9f5]">
                          <td className="max-w-[200px] truncate px-2.5 py-2 font-medium text-ink" title={`${t.name} — ${t.url}`}>
                            {t.name}
                          </td>
                          <td className={`px-2.5 py-2 font-mono font-bold ${methodTone(t.method).text}`}>{t.method}</td>
                          <td className="px-2.5 py-2 font-mono">{t.total}</td>
                          <td className="px-2.5 py-2 font-mono text-emerald-700">{t.success}</td>
                          <td className={`px-2.5 py-2 font-mono ${t.failed ? 'text-red-600' : 'text-mid/60'}`}>{t.failed}</td>
                          <td className="px-2.5 py-2 font-mono">{fmtPct(t.errorRate)}%</td>
                          <td className="px-2.5 py-2 font-mono">{fmtQps(t.qps)}</td>
                          <td className="px-2.5 py-2 font-mono">{fmtMs(l.avgMs)}</td>
                          <td className="px-2.5 py-2 font-mono">{fmtMs(l.p50Ms)}</td>
                          <td className="px-2.5 py-2 font-mono">{fmtMs(l.p95Ms)}</td>
                          <td className="px-2.5 py-2 font-mono">{fmtMs(l.p99Ms)}</td>
                          <td className="px-2.5 py-2 font-mono">{fmtMs(l.maxMs)}</td>
                          <td className="px-2.5 py-2 font-mono text-mid">{fmtSize(t.avgSize)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-1.5 text-[10px] text-mid/70">
                延迟单位 ms；QPS 按整体运行时长计算；响应体超过 5 MB 时按 5 MB 截断统计。
              </p>

              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {report.targets.map((t) => (
                  <div key={t.id} className="rounded-lg border border-subtle bg-[#faf9f5] p-3">
                    <div className="mb-2 truncate text-[11px] font-semibold text-ink" title={t.url}>
                      {t.name}
                      <span className="ml-2 font-mono text-[10px] font-normal text-mid/70">{t.method} {t.url}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(t.statusCounts)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([code, count]) => (
                          <span
                            key={code}
                            className={`rounded-md px-2 py-0.5 font-mono text-[10px] ${
                              code === 'ERR' || !code.startsWith('2')
                                ? 'bg-red-50 text-red-700'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {code} × {count}
                          </span>
                        ))}
                    </div>
                    {t.errors.length > 0 && (
                      <div className="mt-2 border-t border-subtle pt-2 text-[10px] text-red-700">
                        {t.errors.map((e, i) => (
                          <div key={i} className="truncate" title={e}>• {e}</div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <details className="mt-4 rounded-lg border border-subtle bg-[#faf9f5]">
                <summary className="cursor-pointer px-3 py-2 text-[11px] font-medium text-mid hover:text-ink">
                  查看 Markdown 原文
                </summary>
                <pre className="max-h-72 overflow-auto border-t border-subtle bg-white px-3 py-2 font-mono text-[10px] leading-relaxed text-ink">
                  {markdown}
                </pre>
              </details>

              {/* AI analysis */}
              {(aiLoading || aiAnalysis || aiError) ? (
                <div className="mt-4 rounded-xl border border-brand/30 bg-[#fffaf6] p-4">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <Sparkles size={14} className="text-brand" />
                    <h3 className="text-xs font-semibold text-ink">AI 分析报告</h3>
                    <span className="rounded-md bg-brand/10 px-1.5 py-0.5 font-mono text-[10px] text-brand">
                      {aiConfig.model}
                    </span>
                    {aiAnalysis && !aiLoading && (
                      <div className="ml-auto flex items-center gap-2">
                        <button
                          onClick={copyAiAnalysis}
                          className="flex items-center gap-1.5 rounded-lg border border-subtle bg-white px-2.5 py-1 text-[11px] text-ink hover:bg-subtle"
                        >
                          {aiCopied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                          {aiCopied ? '已复制' : '复制 AI 分析'}
                        </button>
                        <button
                          onClick={exportAiAnalysis}
                          className="flex items-center gap-1.5 rounded-lg bg-ink px-2.5 py-1 text-[11px] text-white hover:bg-ink/90"
                        >
                          <Download size={12} /> 导出 AI 分析 .md
                        </button>
                        <button
                          onClick={analyze}
                          title="重新生成"
                          className="rounded-lg border border-subtle bg-white p-1.5 text-mid hover:text-ink"
                        >
                          <RefreshCw size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                  {aiLoading && (
                    <div className="flex items-center gap-2 py-4 text-[11px] text-mid">
                      <Loader2 size={13} className="animate-spin text-brand" />
                      正在将压测数据发送给 {aiConfig.model}，生成性能分析…
                    </div>
                  )}
                  {aiError && (
                    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      <span className="flex-1 break-all">{aiError}</span>
                      <button onClick={onOpenAiConfig} className="shrink-0 font-medium underline">
                        检查配置
                      </button>
                    </div>
                  )}
                  {aiAnalysis && !aiLoading && (
                    <div className="rounded-lg border border-subtle bg-white px-4 py-3">
                      <MarkdownView text={aiAnalysis} />
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-brand/40 bg-[#fffaf6] px-3 py-2.5 text-[11px] text-mid">
                  <Sparkles size={13} className="text-brand" />
                  <span>点击「AI 分析报告」，由已配置的 OpenAPI 大模型生成瓶颈定位与优化建议</span>
                  <button onClick={onOpenAiConfig} className="ml-auto font-medium text-brand hover:underline">
                    配置模型
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-lg border border-subtle bg-[#faf9f5] px-3 py-2.5">
      <div className="text-[10px] text-mid">{label}</div>
      <div
        className={`mt-1 font-mono text-[15px] font-semibold ${
          tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-red-600' : 'text-ink'
        }`}
      >
        {value}
      </div>
    </div>
  )
}
