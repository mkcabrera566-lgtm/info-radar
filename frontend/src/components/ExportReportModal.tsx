import { useEffect, useRef, useState } from 'react'
import { Copy, FileDown, LoaderCircle, X } from 'lucide-react'
import { api, type MarkdownExportResponse, type MarkdownExportScope, type Topic } from '../api/client'
import { getErrorMessage } from './shared'
import MarkdownView from './MarkdownView'

type Props = { topics: Topic[]; initialScope: MarkdownExportScope; initialTopicId?: number; onClose: () => void }

export default function ExportReportModal({ topics, initialScope, initialTopicId, onClose }: Props) {
  const [scope, setScope] = useState(initialScope)
  const [topicId, setTopicId] = useState(initialTopicId ?? topics[0]?.id)
  const selectedTopicId = topicId ?? topics[0]?.id
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState(true)
  const [analysis, setAnalysis] = useState(false)
  const [notes, setNotes] = useState(true)
  const [limit, setLimit] = useState(30)
  const [report, setReport] = useState<MarkdownExportResponse | null>(null)
  const [raw, setRaw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const requestVersion = useRef(0)
  const valid = (scope !== 'topic' || !!selectedTopicId) && Number.isInteger(limit) && limit >= 1 && limit <= 100

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panel.current?.querySelector<HTMLElement>('select')?.focus()
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current() }
      if (event.key !== 'Tab') return
      const nodes = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]')
      if (!nodes?.length) return
      const first = nodes[0], last = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', key, true)
    return () => { requestVersion.current++; window.removeEventListener('keydown', key, true); previous?.focus() }
  }, [])

  // Changing options invalidates both the old preview and any response in flight.
  useEffect(() => { requestVersion.current++; setReport(null); setBusy(false); setError(''); setMessage('') },
    [scope, selectedTopicId, title, summary, analysis, notes, limit])

  const generate = async () => {
    if (!valid || busy) return
    const version = ++requestVersion.current
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await api.exportMarkdown({ scope, topic_id: scope === 'topic' ? selectedTopicId : undefined,
        title: title.trim() || undefined, include_ai_summary: summary, include_deep_analysis: analysis,
        include_notes: notes, limit })
      if (version === requestVersion.current) setReport(result)
    } catch (e) { if (version === requestVersion.current) setError(getErrorMessage(e)) }
    finally { if (version === requestVersion.current) setBusy(false) }
  }
  const field = 'mt-1 w-full rounded-xl border border-[#c4c7c5] bg-white px-3 py-2 text-sm dark:border-[#323a50] dark:bg-[#131620] dark:text-[#eceff4]'
  const button = 'inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm hover:bg-[#e9eef6] disabled:opacity-40 dark:hover:bg-[#2b3142]'

  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4 dark:bg-black/60" onClick={onClose}>
    <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="export-report-title" onClick={event => event.stopPropagation()}
      className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-y-auto rounded-3xl bg-[#f8fafd] p-5 text-[#181a1f] shadow-xl dark:border dark:border-[#272c3a] dark:bg-[#161922] dark:text-[#eceff4]">
      <div className="mb-4 flex items-center justify-between"><h2 id="export-report-title" className="text-lg font-semibold">导出 Markdown 研报</h2><button className={button} aria-label="关闭导出弹窗" onClick={onClose}><X size={20} /></button></div>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void generate() }}>
        <label className="text-sm">导出范围<select className={field} value={scope} onChange={e => setScope(e.target.value as MarkdownExportScope)}>
          <option value="starred">已收藏</option><option value="topic">指定研究专题</option><option value="today">今日精选</option><option value="notes">全部批注笔记</option>
        </select></label>
        {scope === 'topic' && <label className="text-sm">研究专题<select className={field} value={selectedTopicId ?? ''} required onChange={e => setTopicId(Number(e.target.value))}>
          {!topics.length && <option value="">请先创建研究专题</option>}{topics.map(topic => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
        </select></label>}
        <label className="text-sm">自定义标题<input className={field} placeholder="留空使用默认标题" maxLength={120} value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label className="text-sm">条数上限（1–100）<input className={field} type="number" min={1} max={100} required value={Number.isNaN(limit) ? '' : limit} onChange={e => setLimit(e.target.valueAsNumber)} /></label>
        <div className="flex flex-wrap gap-3 text-sm sm:col-span-2">
          <label><input type="checkbox" checked={summary} onChange={e => setSummary(e.target.checked)} /> 包含 AI 摘要</label>
          <label><input type="checkbox" checked={analysis} onChange={e => setAnalysis(e.target.checked)} /> 包含 AI 深度精读</label>
          <label><input type="checkbox" checked={notes} onChange={e => setNotes(e.target.checked)} /> 包含个人批注</label>
        </div>
        <button disabled={busy || !valid} className="inline-flex w-fit items-center gap-2 rounded-full bg-[#0b57d0] px-4 py-2 text-sm text-white disabled:opacity-40">{busy && <LoaderCircle size={15} className="spin" />}{busy ? '生成中…' : '生成研报'}</button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#e6e8ee] pt-3 dark:border-[#272c3a]">
        <button className={button} aria-pressed={!raw} onClick={() => setRaw(false)}>渲染预览</button><button className={button} aria-pressed={raw} onClick={() => setRaw(true)}>Markdown 原文</button>
        <span className="mr-auto text-xs">{report ? `${report.item_count} 条` : '生成后查看预览'}</span>
        <button className={button} disabled={!report} onClick={async () => {
          if (!report) return
          try { await navigator.clipboard.writeText(report.content); setMessage('已复制研报') }
          catch { setError('复制失败，请切换 Markdown 原文手动复制') }
        }}><Copy size={15} />一键复制</button>
        <button className={button} disabled={!report} onClick={() => {
          if (!report) return
          const url = URL.createObjectURL(new Blob([report.content], { type: 'text/markdown;charset=utf-8' }))
          const link = document.createElement('a'); link.href = url; link.download = report.filename
          document.body.appendChild(link); link.click(); link.remove()
          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        }}><FileDown size={15} />下载 .md</button>
      </div>
      <p role="status" className="text-sm text-[#0b57d0] dark:text-[#9ec5fe]">{message}</p>
      <div tabIndex={0} aria-label="研报预览" className="mt-3 min-h-32 overflow-auto rounded-xl bg-white p-4 dark:bg-[#131620]">
        {report ? raw ? <pre className="whitespace-pre-wrap break-words text-sm">{report.content}</pre> : <MarkdownView content={report.content} /> : <p className="text-sm text-[#6c737f] dark:text-[#9aa4b8]">选择范围和内容选项，点击「生成研报」预览。</p>}
      </div>
    </div>
  </div>
}
