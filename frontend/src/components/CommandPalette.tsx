import { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'

export type Command = { id: string; group: string; label: string; keywords?: string; run: () => void }

// Both dialogs contain keyboard focus and restore it to their launcher on close.
export function useDialogFocus(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const root = ref.current!
    const controls = () => Array.from(root.querySelectorAll<HTMLElement>('input, button, [tabindex="0"]'))
      .filter(element => !element.hasAttribute('disabled'))
    controls()[0]?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current(); return }
      if (event.key !== 'Tab') return
      const elements = controls()
      const first = elements[0], last = elements[elements.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    root.addEventListener('keydown', onKey)
    return () => { root.removeEventListener('keydown', onKey); if (previous?.isConnected) previous.focus() }
  }, [])
  return ref
}

function matches(command: Command, query: string) {
  const text = `${command.label} ${command.keywords ?? ''}`.toLocaleLowerCase()
  return query.trim().toLocaleLowerCase().split(/\s+/).every(word => {
    let index = 0
    for (const char of text) if (char === word[index]) index++
    return index === word.length
  })
}

export default function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const ref = useDialogFocus(onClose)
  const filtered = commands.filter(command => matches(command, query))
  const current = Math.min(selected, Math.max(0, filtered.length - 1))
  useEffect(() => { ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [current, query, ref])
  const execute = (command: Command) => { onClose(); command.run() }
  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/40 px-4 pt-[12vh] backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label="全局命令面板" className="w-full max-w-xl overflow-hidden rounded-2xl bg-white text-[#1f1f1f] shadow-2xl ring-1 ring-black/10 dark:bg-[#1b1f2b] dark:text-[#eceff4] dark:ring-white/10"
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (filtered.length) setSelected((current + (event.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length)
          }
          if (event.key === 'Enter' && filtered[current] && event.target instanceof HTMLInputElement) { event.preventDefault(); execute(filtered[current]) }
        }}>
        <div className="flex items-center gap-3 border-b border-gray-200 p-4 dark:border-gray-700">
          <Search size={18} aria-hidden="true" />
          <input aria-label="搜索命令" role="combobox" aria-expanded="true" aria-controls="command-results" aria-autocomplete="list" aria-activedescendant={filtered[current] ? `command-${filtered[current].id}` : undefined}
            value={query} onChange={event => { setQuery(event.target.value); setSelected(0) }} placeholder="搜索命令、专题、领域或信息源…" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-gray-500 dark:placeholder:text-gray-400" />
          <button type="button" aria-label="关闭命令面板" onClick={onClose} className="rounded p-1 hover:bg-gray-100 dark:hover:bg-gray-700"><X size={18} /></button>
        </div>
        <div id="command-results" role="listbox" aria-label="命令" className="max-h-[55vh] overflow-y-auto p-2">
          {filtered.length === 0 && <p className="p-6 text-center text-sm text-gray-500 dark:text-gray-400">没有匹配的命令</p>}
          {filtered.map((command, index) => <div key={command.id}>
            {(index === 0 || command.group !== filtered[index - 1].group) && <div className="px-3 pb-1 pt-3 text-xs font-medium text-gray-500 dark:text-gray-400">{command.group}</div>}
            <button id={`command-${command.id}`} type="button" role="option" aria-selected={index === current} onMouseMove={() => setSelected(index)} onClick={() => execute(command)}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm ${index === current ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-200' : 'hover:bg-gray-100 dark:hover:bg-gray-800'}`}>{command.label}</button>
          </div>)}
        </div>
        <p className="border-t border-gray-200 px-4 py-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">↑ ↓ 选择 · Enter 执行 · Esc 关闭</p>
      </div>
    </div>
  )
}
