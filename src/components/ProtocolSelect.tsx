import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { StreamMode } from '../types'
import { floatingMenuStyle } from '../lib/format'
import { PROTOCOLS, protocolMeta } from '../lib/protocols'

interface ProtocolSelectProps {
  value: StreamMode
  onChange: (mode: StreamMode) => void
}

/** Compact dropdown that switches the request between HTTP, SSE and WebSocket. */
export function ProtocolSelect({ value, onChange }: ProtocolSelectProps) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [anchor, setAnchor] = useState<{ left: number; top: number; bottom: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDocDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  const toggle = () => {
    if (open) {
      setOpen(false)
      return
    }
    const rect = buttonRef.current?.getBoundingClientRect()
    if (!rect) return
    setAnchor({ left: rect.left, top: rect.top, bottom: rect.bottom })
    setActiveIndex(Math.max(0, PROTOCOLS.findIndex((p) => p.value === value)))
    setOpen(true)
  }

  const select = (mode: StreamMode) => {
    onChange(mode)
    setOpen(false)
  }

  const onButtonKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        toggle()
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (i + 1) % PROTOCOLS.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (i - 1 + PROTOCOLS.length) % PROTOCOLS.length)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      select(PROTOCOLS[activeIndex].value)
    }
  }

  const meta = protocolMeta(value)
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="请求协议"
        title="切换协议：HTTP / SSE / WebSocket"
        onClick={toggle}
        onKeyDown={onButtonKeyDown}
        className={`flex items-center gap-1.5 rounded-lg border border-subtle bg-[#f4f3ee] py-2 pl-2.5 pr-2 text-xs font-semibold transition-colors hover:bg-[#eeece5] ${meta.text}`}
      >
        <span className={`size-1.5 rounded-full ${meta.dot}`} />
        {meta.label}
        <ChevronDown size={12} className="text-mid" />
      </button>
      {open && anchor && (
        <div
          ref={menuRef}
          role="listbox"
          aria-label="请求协议"
          style={floatingMenuStyle(anchor, 260, 286)}
          className="z-50 flex flex-col overflow-hidden rounded-lg border border-subtle bg-white shadow-[0_10px_30px_#1414131f]"
        >
          <div className="shrink-0 border-b border-subtle bg-[#faf9f5] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-mid">
            请求协议
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {PROTOCOLS.map((item, index) => (
              <button
                key={item.value}
                type="button"
                role="option"
                aria-selected={item.value === value}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => select(item.value)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                  index === activeIndex ? 'bg-brand/10' : 'hover:bg-subtle/60'
                }`}
              >
                <span className={`size-1.5 shrink-0 rounded-full ${item.dot}`} />
                <span className="min-w-0 flex-1">
                  <span className={`block font-mono text-xs font-bold ${item.text}`}>{item.label}</span>
                  <span className="block truncate text-[10px] text-mid">{item.hint}</span>
                </span>
                {item.value === value && <Check size={12} className="shrink-0 text-mid" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
