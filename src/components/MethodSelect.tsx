import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { METHODS, type HttpMethod } from '../types'
import { floatingMenuStyle, methodTone } from '../lib/format'

interface MethodSelectProps {
  value: HttpMethod
  onChange: (method: HttpMethod) => void
}

export function MethodSelect({ value, onChange }: MethodSelectProps) {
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
    setActiveIndex(Math.max(0, METHODS.indexOf(value)))
    setOpen(true)
  }

  const select = (method: HttpMethod) => {
    onChange(method)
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
      setActiveIndex((i) => (i + 1) % METHODS.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (i - 1 + METHODS.length) % METHODS.length)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      select(METHODS[activeIndex])
    }
  }

  const tone = methodTone(value)
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={onButtonKeyDown}
        className={`flex items-center gap-1.5 rounded-lg border border-subtle bg-[#f4f3ee] py-2 pl-3 pr-2.5 font-mono text-xs font-bold transition-colors hover:bg-[#eeece5] ${tone.text}`}
      >
        <span className={`size-1.5 rounded-full ${tone.dot}`} />
        {value}
        <ChevronDown size={12} className="text-mid" />
      </button>
      {open && anchor && (
        <div
          ref={menuRef}
          role="listbox"
          aria-label="请求方法"
          style={floatingMenuStyle(anchor, 148, 260)}
          className="z-50 flex flex-col overflow-hidden rounded-lg border border-subtle bg-white shadow-[0_10px_30px_#1414131f]"
        >
          <div className="shrink-0 border-b border-subtle bg-[#faf9f5] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-mid">
            请求方法
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {METHODS.map((method, index) => {
              const t = methodTone(method)
              return (
                <button
                  key={method}
                  type="button"
                  role="option"
                  aria-selected={method === value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => select(method)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 font-mono text-xs font-bold transition-colors ${
                    index === activeIndex ? 'bg-brand/10' : 'hover:bg-subtle/60'
                  } ${t.text}`}
                >
                  <span className={`size-1.5 shrink-0 rounded-full ${t.dot}`} />
                  <span className="flex-1 text-left">{method}</span>
                  {method === value && <Check size={12} className="shrink-0" />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}
