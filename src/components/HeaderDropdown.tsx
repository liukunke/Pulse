import type { CSSProperties, RefObject } from 'react'
import type { HeaderPreset } from '../lib/headerPresets'

interface HeaderDropdownProps {
  presets: HeaderPreset[]
  activeIndex: number
  onHover: (index: number) => void
  onSelect: (preset: HeaderPreset) => void
  style: CSSProperties
  menuRef: RefObject<HTMLDivElement>
  title?: string
}

export function HeaderDropdown({
  presets,
  activeIndex,
  onHover,
  onSelect,
  style,
  menuRef,
  title = '常用请求头',
}: HeaderDropdownProps) {
  return (
    <div
      ref={menuRef}
      style={style}
      className="z-50 flex flex-col overflow-hidden rounded-lg border border-subtle bg-white shadow-[0_10px_30px_#1414131f]"
      role="listbox"
      aria-label={title}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-subtle bg-[#faf9f5] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-mid">
        <span>{title}</span>
        <span className="font-mono font-normal">{presets.length}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {presets.length === 0 ? (
          <div className="px-2 py-4 text-center text-[11px] text-mid/70">
            无匹配项，可直接输入自定义名称
          </div>
        ) : (
          presets.map((preset, index) => (
            <button
              key={`${preset.key}:${preset.value}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              title={preset.value ? `${preset.key}: ${preset.value}` : preset.key}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => onHover(index)}
              onClick={() => onSelect(preset)}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                index === activeIndex ? 'bg-brand/10' : 'hover:bg-subtle/60'
              }`}
            >
              <span
                className={`min-w-0 shrink-0 font-mono text-[11px] font-semibold ${
                  index === activeIndex ? 'text-brand' : 'text-ink'
                }`}
              >
                {preset.key}
              </span>
              <span className="min-w-0 flex-1 truncate text-[10px] text-mid">
                {preset.description}
              </span>
              {preset.value && (
                <span className="max-w-[110px] truncate font-mono text-[10px] text-mid/60">
                  {preset.value.trim()}
                </span>
              )}
            </button>
          ))
        )}
      </div>
      <div className="shrink-0 border-t border-subtle px-3 py-1 text-[10px] text-mid/60">
        ↑↓ 选择 · Enter 确认 · Esc 关闭
      </div>
    </div>
  )
}
