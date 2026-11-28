import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { api, type Source, type Topic, type TopicCreate } from '../api/client'
import { getErrorMessage } from './shared'

type Props = { topic: Topic | null; sources: Source[]; onClose: () => void; onSaved: () => void }

export default function TopicModal({ topic, sources, onClose, onSaved }: Props) {
  const [name, setName] = useState(topic?.name ?? '')
  const [question, setQuestion] = useState(topic?.question ?? '')
  const [keywords, setKeywords] = useState(topic?.keywords.join(', ') ?? '')
  const [exclude, setExclude] = useState(topic?.exclude_keywords.join(', ') ?? '')
  const [preferred, setPreferred] = useState(topic?.preferred_source_ids ?? [])
  const [enabled, setEnabled] = useState(topic?.enabled ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panel.current?.querySelector('input')?.focus()
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab') return
      const nodes = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)')
      if (!nodes?.length) return
      const first = nodes[0], last = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); previous?.focus() }
  }, [onClose])
  const split = (value: string) => value.split(/[,，\n]/).map(word => word.trim()).filter(Boolean)
  const field = 'w-full rounded-xl border border-[#c4c7c5] bg-white px-3 py-2 text-sm dark:border-[#323a50] dark:bg-[#131620] dark:text-[#eceff4]'
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 dark:bg-black/60" onClick={onClose}>
    <div ref={panel} role="dialog" aria-modal="true" aria-label={topic ? '编辑研究专题' : '新建研究专题'} onClick={event => event.stopPropagation()} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-[#f8fafd] p-6 text-[#181a1f] shadow-xl dark:border dark:border-[#272c3a] dark:bg-[#161922] dark:text-[#eceff4]">
      <div className="mb-5 flex items-center justify-between"><h2 className="text-xl">{topic ? '编辑研究专题' : '新建研究专题'}</h2><button aria-label="关闭专题弹窗" onClick={onClose}><X size={20} /></button></div>
      <form className="space-y-4" onSubmit={async event => {
        event.preventDefault()
        if (busy) return
        setBusy(true); setError('')
        const body: TopicCreate = { name, question, keywords: split(keywords), exclude_keywords: split(exclude), preferred_source_ids: preferred, enabled }
        try { if (topic) await api.updateTopic(topic.id, body); else await api.createTopic(body); onSaved() }
        catch (e) { setError(getErrorMessage(e)) } finally { setBusy(false) }
      }}>
        <label className="block text-sm">专题名称<input className={field} required maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="block text-sm">长期研究问题<textarea className={field} maxLength={400} rows={3} value={question} onChange={e => setQuestion(e.target.value)} /></label>
        <label className="block text-sm">关注关键词（逗号或换行分隔）<textarea className={field} rows={2} value={keywords} onChange={e => setKeywords(e.target.value)} /></label>
        <label className="block text-sm">排除词（逗号或换行分隔）<textarea className={field} rows={2} value={exclude} onChange={e => setExclude(e.target.value)} /></label>
        <fieldset><legend className="mb-2 text-sm">偏好信息源</legend><div className="max-h-36 space-y-2 overflow-y-auto">{sources.map(source => <label key={source.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={preferred.includes(source.id)} onChange={e => setPreferred(ids => e.target.checked ? [...ids, source.id] : ids.filter(id => id !== source.id))} />{source.name}</label>)}</div></fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />启用专题画像</label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button disabled={busy || !name.trim()} className="rounded-full bg-[#0b57d0] px-5 py-2 text-sm text-white disabled:opacity-50">{busy ? '保存中…' : '保存专题'}</button>
      </form>
    </div>
  </div>
}
