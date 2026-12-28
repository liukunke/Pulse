import type { LoadTestReport } from '../types'

export const fmtMs = (value: number) =>
  value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)

export const fmtQps = (value: number) => value.toFixed(2)

export const fmtPct = (value: number) => value.toFixed(2)

export const fmtSize = (bytes: number) =>
  bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes.toFixed(0)} B`

export const fmtDuration = (ms: number) =>
  ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`

const escapeCell = (value: string) => value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

const fmtTime = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN', { hour12: false })
}

/** Pure Markdown serializer for a completed load test report. */
export function buildLoadTestMarkdown(report: LoadTestReport): string {
  const lines: string[] = [
    '# Pulse API Studio 压测报告',
    '',
    `- 开始时间：${fmtTime(report.startedAt)}`,
    `- 结束时间：${fmtTime(report.finishedAt)}`,
    `- 运行时长：${fmtDuration(report.elapsedMs)}`,
    `- 并发数：${report.concurrency}；每接口请求数：${report.iterationsPerTarget}`,
    `- 结果状态：${report.cancelled ? '已手动取消' : '已完成'}`,
    '',
    '## 总体概览',
    '',
    '| 指标 | 数值 |',
    '| --- | --- |',
    `| 总请求数 | ${report.totalRequests} |`,
    `| 成功 / 失败 | ${report.totalSuccess} / ${report.totalFailed} |`,
    `| 错误率 | ${fmtPct(report.errorRate)}% |`,
    `| 吞吐量 | ${fmtQps(report.qps)} req/s |`,
    `| 延迟（最小 / 平均 / 最大） | ${fmtMs(report.latency.minMs)} / ${fmtMs(report.latency.avgMs)} / ${fmtMs(report.latency.maxMs)} ms |`,
    `| 延迟分位（P50 / P95 / P99） | ${fmtMs(report.latency.p50Ms)} / ${fmtMs(report.latency.p95Ms)} / ${fmtMs(report.latency.p99Ms)} ms |`,
    '',
    '## 接口明细',
    '',
    '| 接口 | 方法 | URL | 总数 | 成功 | 失败 | 错误率 | QPS | 平均 | P50 | P95 | P99 | 最大 |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ]

  for (const t of report.targets) {
    const l = t.latency
    lines.push(
      `| ${escapeCell(t.name)} | ${escapeCell(t.method)} | ${escapeCell(t.url)} | ${t.total} | ${t.success} | ${t.failed} | ${fmtPct(t.errorRate)}% | ${fmtQps(t.qps)} | ${fmtMs(l.avgMs)} | ${fmtMs(l.p50Ms)} | ${fmtMs(l.p95Ms)} | ${fmtMs(l.p99Ms)} | ${fmtMs(l.maxMs)} |`
    )
  }

  lines.push('', '## 状态码分布', '')
  for (const t of report.targets) {
    lines.push(`### ${escapeCell(t.name)}`, '', '| 状态码 | 次数 |', '| --- | ---: |')
    for (const [code, count] of Object.entries(t.statusCounts).sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`| ${escapeCell(code)} | ${count} |`)
    }
    lines.push('')
  }

  const withErrors = report.targets.filter((t) => t.errors.length > 0)
  if (withErrors.length > 0) {
    lines.push('## 错误样本', '')
    for (const t of withErrors) {
      lines.push(`- **${escapeCell(t.name)}**：${t.errors.map((e) => `\`${escapeCell(e)}\``).join('、')}`)
    }
    lines.push('')
  }

  return lines.join('\n')
}
