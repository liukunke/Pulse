import { Plus, ArrowRight, Zap, Clock3, Layers, Activity, RefreshCw } from 'lucide-react'

interface WelcomeProps {
  onNew: () => void
  onLoadTest: () => void
  historyCount: number
  collectionCount: number
  requestCount: number
  version: string
  onCheckUpdate: () => void
  updateAvailable: boolean
}

export function Welcome({
  onNew,
  onLoadTest,
  historyCount,
  collectionCount,
  requestCount,
  version,
  onCheckUpdate,
  updateAvailable,
}: WelcomeProps) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-canvas px-8 py-10">
      <div className="w-full max-w-[460px]">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-4 flex size-12 items-center justify-center rounded-xl bg-ink">
            <Zap size={22} strokeWidth={2.4} className="text-[#faf9f5]" />
          </div>
          <h1 className="text-[22px] font-semibold tracking-tight text-ink">Pulse API Studio</h1>
          <p className="mt-1.5 text-[13px] text-mid">轻量级桌面 HTTP 调试工具，随时开始一次请求</p>
        </div>

        <div className="rounded-2xl border border-subtle bg-surface p-6 shadow-[0_2px_16px_#14141308]">
          <button
            onClick={onNew}
            className="group flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-5 py-3.5 text-sm font-semibold text-white transition-all hover:bg-brand-hover active:scale-[0.99]"
          >
            <Plus size={17} strokeWidth={2.4} />
            新建请求
            <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
          </button>
          <button
            onClick={onLoadTest}
            className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl border border-subtle bg-[#faf9f5] px-5 py-2.5 text-xs font-medium text-ink transition-colors hover:bg-subtle"
          >
            <Activity size={14} /> 打开压力测试（多 API 并发）
          </button>
          <p className="mt-2.5 text-center text-[11px] text-mid/70">
            或按 Ctrl / ⌘ + T 创建请求标签
          </p>

          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-subtle pt-5">
            <div className="rounded-xl bg-[#faf9f5] px-3.5 py-3">
              <div className="flex items-center gap-1.5 text-[11px] text-mid">
                <Layers size={12} /> 已保存集合
              </div>
              <div className="mt-1.5 text-base font-semibold text-ink">
                {collectionCount}
                <span className="ml-1 text-[11px] font-normal text-mid">
                  分组 · {requestCount} 条请求
                </span>
              </div>
            </div>
            <div className="rounded-xl bg-[#faf9f5] px-3.5 py-3">
              <div className="flex items-center gap-1.5 text-[11px] text-mid">
                <Clock3 size={12} /> 最近历史
              </div>
              <div className="mt-1.5 text-base font-semibold text-ink">
                {historyCount}
                <span className="ml-1 text-[11px] font-normal text-mid">条记录</span>
              </div>
            </div>
          </div>

          <p className="mt-4 text-center text-[11px] text-mid/70">
            也可以从左侧边栏打开已保存的请求或历史记录
          </p>
          <div className="mt-3 flex justify-center border-t border-subtle pt-3">
            <button
              onClick={onCheckUpdate}
              aria-label="检查更新"
              className="flex items-center gap-1.5 rounded px-2 py-1 text-[11px] text-mid transition-colors hover:bg-subtle hover:text-ink"
            >
              <RefreshCw size={11} strokeWidth={1.8} />
              检查更新 · v{version}
              {updateAvailable && <span className="size-1.5 rounded-full bg-emerald-500" title="发现新版本" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
