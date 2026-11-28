import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { api, type Item, type MuteRule, type FeedbackRule, type Topic, type Source } from '../api/client'
import { getErrorMessage } from './shared'

type Props = {
  feedbackRules: FeedbackRule[]; topics: Topic[]; sources: Source[]
  onRevokeFeedback: (id: number) => Promise<void>; pending: Set<string>
  rules: MuteRule[]; revision: number; onClose: () => void; onChanged: () => void }
export default function FilterDrawer({ feedbackRules, topics, sources, onRevokeFeedback, pending, rules, revision, onClose, onChanged }: Props) {
  const [tab, setTab] = useState<'rules' | 'feedback' | 'dismissed' | 'muted'>('rules')
  const [keyword, setKeyword] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panel.current?.focus()
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab') {
        const nodes = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, [tabindex="0"]')
        if (!nodes?.length) return
        const first = nodes[0], last = nodes[nodes.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); previous?.focus() }
  }, [onClose])
  useEffect(() => {
    if (tab === 'rules' || tab === 'feedback') return
    const controller = new AbortController()
    setLoading(true); setError('')
    api.items({ noise_mode: tab, limit: 50, offset: page * 50 }, controller.signal).then(result => {
      if (!controller.signal.aborted) { setItems(result.items); setTotal(result.total); if (page && !result.items.length) setPage(0) }
    }).catch(e => { if (!controller.signal.aborted) setError(getErrorMessage(e)) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [tab, page, revision])
  async function act(work: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setError('')
    try { await work(); onChanged() } catch (e) { setError(getErrorMessage(e)) } finally { setBusy(false) }
  }
  const button = 'rounded-full bg-[#d3e3fd] px-4 py-2 text-[13px] text-[#041e49] disabled:opacity-50 dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
  return <div className="fixed inset-0 z-50 bg-black/30 dark:bg-black/60" onClick={onClose}>
    <aside ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="过滤规则" onClick={e => e.stopPropagation()} className="absolute inset-y-3 right-3 flex w-[min(540px,calc(100vw-24px))] flex-col rounded-[28px] bg-[#f8fafd] p-6 text-[#181a1f] shadow-xl outline-none dark:border dark:border-[#272c3a] dark:bg-[#161922] dark:text-[#eceff4]">
      <div className="flex items-center justify-between"><h2 className="text-xl">过滤规则</h2><button aria-label="关闭过滤规则" onClick={onClose}><X size={22} /></button></div>
      <div role="tablist" className="my-5 flex rounded-full bg-[#e9eef6] p-1 dark:bg-[#1e222e]">{(['rules', 'feedback', 'dismissed', 'muted'] as const).map((value, i) => <button key={value} role="tab" aria-selected={tab === value} onClick={() => { setTab(value); setPage(0); setError('') }} className={`flex-1 rounded-full py-2 text-sm ${tab === value ? 'bg-white shadow-sm dark:bg-[#2b3142] dark:text-[#f3f6fc]' : 'dark:text-[#8f99ad]'}`}>{['屏蔽词规则', '偏好反馈', '手动隐藏', '规则命中'][i]}</button>)}</div>
      {error && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-[#f28b82]">{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'feedback' ? <>
          <p className="mb-4 text-sm text-[#5f6368] dark:text-[#8f99ad]">显式反馈调整排序，可随时撤销。收藏仅作为书签。</p>
          {!feedbackRules.length && <p className="text-sm">暂无偏好反馈</p>}
          {feedbackRules.map(rule => <article key={rule.id} className="mb-3 rounded-2xl bg-white p-4 text-sm dark:bg-[#1d212e]">
            <p>{rule.sentiment === 'boost' ? '提权 +2' : '降权 -2'} · {rule.target_type === 'source' ? `信息源「${sources.find(source => String(source.id) === rule.target_value)?.name ?? rule.target_value}」` : `${rule.target_type === 'tag' ? '#' : '关键词：'}${rule.target_value}`}</p>
            <p className="mt-1 text-xs text-[#5f6368] dark:text-[#8f99ad]">作用域：{rule.scope === 'global' ? '全局' : rule.scope === 'topic' ? `专题「${topics.find(topic => topic.id === rule.scope_id)?.name ?? rule.scope_id}」` : `信息源「${sources.find(source => source.id === rule.scope_id)?.name ?? rule.scope_id}」`}</p>
            {rule.reason && <p className="mt-2 text-xs">原因：{rule.reason}</p>}
            <button className={`${button} mt-3`} disabled={pending.has(`feedback-${rule.id}`)} onClick={() => void onRevokeFeedback(rule.id)}>撤销</button>
          </article>)}
        </> : tab === 'rules' ? <><p className="mb-4 text-sm text-[#5f6368] dark:text-[#8f99ad]">仅匹配标题与标签，英文按词边界匹配，不影响「已收藏」。</p>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void act(async () => { await api.createMuteRule(keyword); setKeyword('') }) }}><input aria-label="屏蔽词" maxLength={60} required value={keyword} onChange={e => setKeyword(e.target.value)} className="min-w-0 flex-1 rounded-full border border-[#c4c7c5] bg-white px-4 py-2 dark:border-[#323a50] dark:bg-[#131620]" /><button disabled={busy || !keyword.trim()} className={button}>添加</button></form>
          <div className="mt-5 flex flex-wrap gap-2">{rules.map(rule => <span key={rule.id} className="flex items-center gap-2 rounded-full bg-[#e9eef6] px-4 py-2 text-sm dark:bg-[#1e222e]">{rule.keyword}<button disabled={busy} aria-label={`删除屏蔽词 ${rule.keyword}`} onClick={() => void act(() => api.deleteMuteRule(rule.id))}><X size={14} /></button></span>)}</div>{!rules.length && <p className="mt-5 text-sm">暂无屏蔽词</p>}</> : loading ? <p>加载中…</p> : <>
          {!items.length && <p>暂无条目</p>}{items.map(item => <article key={item.id} className="mb-3 rounded-[20px] bg-white p-4 dark:bg-[#1d212e]"><h3 className="mb-2 text-sm font-medium">{item.title}</h3>
            {item.muted_by.length > 0 && <p className="mb-2 text-xs text-[#5f6368] dark:text-[#8f99ad]">{tab === 'dismissed' ? '同时命中屏蔽词：' : '命中屏蔽词：'}{item.muted_by.map(word => <span key={word} className="mr-1 inline-block rounded-full bg-[#e9eef6] px-2 py-1 dark:bg-[#2a3042]">{word}</span>)}{tab === 'dismissed' && '需移除规则才会在主信息流出现。'}</p>}
            {tab === 'dismissed' ? <button disabled={busy} className={button} onClick={() => void act(() => api.updateItem(item.id, { is_dismissed: false }))}>恢复显示</button> : item.muted_by.map(word => { const rule = rules.find(r => r.keyword === word); return rule && <button key={rule.id} disabled={busy} className={`${button} mr-2 mb-2`} onClick={() => void act(() => api.deleteMuteRule(rule.id))}>移除规则「{word}」</button> })}
          </article>)}
          <div className="flex items-center justify-between"><button className={button} disabled={!page} onClick={() => setPage(p => p - 1)}>上一页</button><span className="text-xs">共 {total} 条</span><button className={button} disabled={(page + 1) * 50 >= total} onClick={() => setPage(p => p + 1)}>下一页</button></div>
        </>}
      </div>
    </aside>
  </div>
}
