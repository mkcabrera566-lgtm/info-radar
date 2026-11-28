import { useEffect, useRef, useState } from 'react'
import { Download, LoaderCircle, X } from 'lucide-react'
import { api, type ImportSourcesResult, type SourceCreate } from '../api/client'
import { getErrorMessage } from './shared'

export default function SourceImportExportModal({ onClose, onImported }: {
  onClose: () => void; onImported: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ImportSourcesResult | null>(null)
  useEffect(() => { dialog.current?.showModal() }, [])

  async function download(format: 'opml' | 'json') {
    setBusy(true); setError('')
    try {
      const content = format === 'opml' ? await api.exportOpml()
        : JSON.stringify(await api.exportSourcesJson(), null, 2)
      const url = URL.createObjectURL(new Blob([content], {
        type: format === 'opml' ? 'application/xml;charset=utf-8' : 'application/json;charset=utf-8',
      }))
      const link = document.createElement('a')
      link.href = url
      link.download = format === 'opml' ? 'info-radar-rss.opml' : 'info-radar-sources.json'
      document.body.append(link); link.click(); link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setError(getErrorMessage(e)) }
    finally { setBusy(false) }
  }

  async function importText() {
    setBusy(true); setError(''); setResult(null)
    try {
      const content = text.trim().replace(/^\uFEFF/, '')
      let response: ImportSourcesResult
      if (content.startsWith('<')) response = await api.importOpml(content)
      else {
        const parsed: unknown = JSON.parse(content)
        const sources = Array.isArray(parsed) ? parsed
          : parsed && typeof parsed === 'object' && 'sources' in parsed ? parsed.sources : null
        if (!Array.isArray(sources)) throw new Error('JSON 必须包含 sources 数组')
        response = await api.importSourcesJson(sources as SourceCreate[])
      }
      setResult(response)
      if (response.imported > 0) onImported()
    } catch (e) { setError(getErrorMessage(e)) }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} aria-labelledby="source-io-title"
    onCancel={e => { e.preventDefault(); if (!busy) onClose() }}
    className="m3-dialog m-auto max-h-[90vh] w-[520px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-[28px] border-0 bg-white p-7 text-[#1f1f1f] shadow-2xl dark:bg-[#161922] dark:text-[#eceff4]">
    <div className="flex items-center justify-between">
      <h2 id="source-io-title" className="text-xl font-medium">导入 / 导出信息源</h2>
      <button aria-label="关闭" disabled={busy} onClick={onClose} className="rounded-full p-2 hover:bg-[#f0f4f9] dark:hover:bg-[#242938]"><X size={18} /></button>
    </div>
    <h3 className="mt-5 text-sm font-medium">导出订阅</h3>
    <div className="mt-3 flex flex-wrap gap-2">
      <button disabled={busy} onClick={() => void download('opml')} className="flex items-center gap-2 rounded-full bg-[#e8f0fe] px-4 py-2 text-sm text-[#0b57d0] disabled:opacity-50 dark:bg-[#1d2d4a] dark:text-[#9ec5fe]"><Download size={15} />OPML（仅 RSS）</button>
      <button disabled={busy} onClick={() => void download('json')} className="flex items-center gap-2 rounded-full bg-[#e8f0fe] px-4 py-2 text-sm text-[#0b57d0] disabled:opacity-50 dark:bg-[#1d2d4a] dark:text-[#9ec5fe]"><Download size={15} />JSON（全部源）</button>
    </div>
    <h3 className="mt-6 text-sm font-medium">导入订阅</h3>
    <p className="mt-1 text-xs text-[#5f6368] dark:text-[#8f99ad]">选择 OPML、XML 或 JSON 文件，也可粘贴内容。重复订阅会自动跳过。</p>
    <input type="file" aria-label="选择订阅文件" accept=".opml,.xml,.json" disabled={busy}
      className="mt-3 w-full text-sm" onChange={async e => {
        const file = e.target.files?.[0]
        if (!file) return
        setBusy(true); setError(''); setResult(null)
        try { setText(await file.text()) } catch (error) { setError(getErrorMessage(error)) }
        finally { setBusy(false) }
      }} />
    <textarea aria-label="订阅文件内容" value={text} disabled={busy}
      onChange={e => { setText(e.target.value); setResult(null) }} placeholder="粘贴 OPML XML 或原生 JSON…"
      className="mt-3 h-40 w-full resize-y rounded-xl border border-[#dadce0] bg-white p-3 text-sm outline-none focus:border-[#0b57d0] dark:border-[#323a50] dark:bg-[#131620]" />
    {error && <p role="alert" className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-[#fce8e6] p-3 text-sm text-[#c5221f] dark:bg-[#3a1a1d] dark:text-[#f28b82]">{error}</p>}
    {result && <div role="status" className="mt-3 rounded-xl bg-[#f0f4f9] p-3 text-sm dark:bg-[#1e222e]">
      <p>新增 {result.imported} 个、跳过重复 {result.skipped} 个</p>
      {result.errors.length > 0 && <ul className="mt-2 max-h-40 list-inside list-disc overflow-y-auto break-words text-[#b3261e]">{result.errors.map((entry, i) => <li key={i}>{entry}</li>)}</ul>}
    </div>}
    <div className="mt-5 flex justify-end">
      <button disabled={busy || !text.trim()} onClick={() => void importText()}
        className="flex items-center gap-2 rounded-full bg-[#0b57d0] px-5 py-2 text-sm text-white disabled:opacity-50">
        {busy && <LoaderCircle size={15} className="spin" />} {busy ? '处理中…' : '导入'}
      </button>
    </div>
  </dialog>
}
