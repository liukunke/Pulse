import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import { newRow, uid, type KeyValueRow } from '../types'
import { filterHeaderPresets, type HeaderPreset } from '../lib/headerPresets'
import { floatingMenuStyle } from '../lib/format'
import { HeaderDropdown } from './HeaderDropdown'

interface KeyValueEditorProps {
  rows: KeyValueRow[]
  onChange: (rows: KeyValueRow[]) => void
  keyPlaceholder?: string
  valuePlaceholder?: string
  /** When provided, the Key column becomes an autocomplete combobox and a
   *  quick-add dropdown appears below the rows. */
  suggestions?: HeaderPreset[]
}

interface MenuState {
  scope: string
  anchor: { left: number; top: number; bottom: number }
  showAll: boolean
}

const QUICK_ADD_SCOPE = '__quick__'

export function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder = 'Key',
  valuePlaceholder = 'Value',
  suggestions,
}: KeyValueEditorProps) {
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const placeholderId = useRef(`placeholder-${uid()}`).current
  const menuRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const keyRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const valueRefs = useRef<Record<string, HTMLInputElement | null>>({})

  // Always render at least one editable row without persisting an empty row.
  // The virtual row keeps a stable id so editing it does not lose input focus.
  const isVirtualPlaceholder = rows.length === 0
  const viewRows = useMemo(
    () => (rows.length > 0 ? rows : [newRow({ id: placeholderId })]),
    [rows, placeholderId]
  )

  const update = (id: string, patch: Partial<KeyValueRow>) =>
    onChange(viewRows.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  const remove = (id: string) => {
    if (isVirtualPlaceholder) return
    onChange(viewRows.filter((r) => r.id !== id))
  }

  const visiblePresets = useMemo(() => {
    if (!menu || !suggestions) return []
    if (menu.scope === QUICK_ADD_SCOPE || menu.showAll) return suggestions
    const row = viewRows.find((r) => r.id === menu.scope)
    return filterHeaderPresets(row?.key || '', suggestions)
  }, [menu, suggestions, viewRows])

  useEffect(() => setActiveIndex(0), [menu?.scope, menu?.showAll, visiblePresets.length])

  useEffect(() => {
    if (!menu) return
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (menuRef.current?.contains(target)) return
      if ((target as HTMLElement).closest?.('[data-header-menu-trigger]')) return
      setMenu(null)
    }
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return
      setMenu(null)
    }
    document.addEventListener('mousedown', onDocDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [menu])

  const openMenu = (scope: string, el: HTMLElement, showAll: boolean) => {
    const rect = el.getBoundingClientRect()
    setMenu({ scope, anchor: { left: rect.left, top: rect.top, bottom: rect.bottom }, showAll })
  }

  const applyPreset = (preset: HeaderPreset) => {
    if (!menu) return
    if (menu.scope === QUICK_ADD_SCOPE) {
      const existing = viewRows.find((r) => r.key.toLowerCase() === preset.key.toLowerCase())
      if (existing) {
        keyRefs.current[existing.id]?.focus()
      } else {
        onChange([...viewRows, newRow({ key: preset.key, value: preset.value })])
      }
    } else {
      const rowId = menu.scope
      if (isVirtualPlaceholder && rowId === placeholderId) {
        onChange([newRow({ id: placeholderId, key: preset.key, value: preset.value })])
        setTimeout(() => valueRefs.current[placeholderId]?.focus(), 0)
      } else {
        const currentValue = viewRows.find((r) => r.id === rowId)?.value ?? ''
        update(rowId, {
          key: preset.key,
          value: currentValue.trim() ? currentValue : preset.value,
        })
        setTimeout(() => valueRefs.current[rowId]?.focus(), 0)
      }
    }
    setMenu(null)
  }

  const onKeyKeyDown = (e: KeyboardEvent<HTMLInputElement>, rowId: string) => {
    const isOpen = menu?.scope === rowId
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault()
      setMenu(null)
      return
    }
    if (!isOpen || visiblePresets.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (i + 1) % visiblePresets.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (i - 1 + visiblePresets.length) % visiblePresets.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      applyPreset(visiblePresets[Math.min(activeIndex, visiblePresets.length - 1)])
    }
  }

  return (
    <div ref={containerRef} className="flex h-full flex-col">
      {/* Table header */}
      <div className="grid shrink-0 grid-cols-[28px_1fr_1.4fr_32px] gap-2 border-b border-subtle bg-[#faf9f5] px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-mid">
        <span />
        <span>Key</span>
        <span>Value</span>
        <span />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {viewRows.map((row) => (
          <div
            key={row.id}
            className="grid grid-cols-[28px_1fr_1.4fr_32px] items-center gap-2 border-b border-subtle/70 px-3 py-1.5"
          >
            <input
              type="checkbox"
              checked={row.enabled}
              onChange={(e) => update(row.id, { enabled: e.target.checked })}
              className="size-3.5 accent-[#d97757]"
              aria-label="启用此行"
            />
            <div className="relative min-w-0">
              <input
                ref={(el) => {
                  keyRefs.current[row.id] = el
                }}
                value={row.key}
                onChange={(e) => {
                  update(row.id, { key: e.target.value })
                  setActiveIndex(0)
                  if (suggestions) openMenu(row.id, e.currentTarget, false)
                }}
                onFocus={(e) => {
                  if (suggestions) openMenu(row.id, e.currentTarget, false)
                }}
                onKeyDown={(e) => onKeyKeyDown(e, row.id)}
                placeholder={keyPlaceholder}
                autoComplete="off"
                spellCheck={false}
                role={suggestions ? 'combobox' : undefined}
                aria-expanded={suggestions ? menu?.scope === row.id : undefined}
                className={`w-full rounded border border-transparent bg-transparent py-1 font-mono text-xs placeholder:text-mid/50 focus:border-brand/50 focus:bg-white ${
                  suggestions ? 'pr-6' : 'px-1.5'
                }`}
              />
              {suggestions && (
                <button
                  type="button"
                  data-header-menu-trigger
                  title="选择常用请求头"
                  aria-label="选择常用请求头"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => openMenu(row.id, e.currentTarget, true)}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-mid/70 transition-colors hover:text-brand"
                >
                  <ChevronDown size={12} />
                </button>
              )}
            </div>
            <input
              ref={(el) => {
                valueRefs.current[row.id] = el
              }}
              value={row.value}
              onChange={(e) => update(row.id, { value: e.target.value })}
              placeholder={valuePlaceholder}
              className="w-full rounded border border-transparent bg-transparent px-1.5 py-1 font-mono text-xs placeholder:text-mid/50 focus:border-brand/50 focus:bg-white"
            />
            <button
              onClick={() => remove(row.id)}
              title="删除此行"
              className="rounded p-1.5 text-mid transition-colors hover:bg-red-50 hover:text-red-600 active:scale-95"
            >
              <Trash2 size={13} />
            </button>
          </div>
        ))}

        {/* Add controls sit directly below the rows, not pinned to the panel bottom. */}
        <div className="flex items-center gap-1 px-3 py-2">
          <button
            onClick={() => onChange([...viewRows, newRow()])}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
          >
            <Plus size={13} /> 添加一行
          </button>
          {suggestions && (
            <button
              type="button"
              data-header-menu-trigger
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => openMenu(QUICK_ADD_SCOPE, e.currentTarget, true)}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-mid transition-colors hover:bg-subtle hover:text-ink active:scale-95"
            >
              快捷添加请求头 <ChevronDown size={12} />
            </button>
          )}
        </div>
      </div>

      {menu && suggestions && (
        <HeaderDropdown
          presets={visiblePresets}
          activeIndex={activeIndex}
          onHover={setActiveIndex}
          onSelect={applyPreset}
          style={floatingMenuStyle(menu.anchor)}
          menuRef={menuRef}
          title={menu.scope === QUICK_ADD_SCOPE ? '快捷添加请求头' : '常用请求头'}
        />
      )}
    </div>
  )
}
