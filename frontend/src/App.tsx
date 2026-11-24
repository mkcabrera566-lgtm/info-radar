import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Activity, ArrowUpRight, Check, ChevronLeft, ChevronRight, Circle, Inbox, LoaderCircle, Plus, Radio, RefreshCw, Search, Sparkles, Star, Trash2, X } from 'lucide-react'
import { api, relativeTime, type DigestToday, type Item, type ItemQuery, type Source, type SourceType } from './api/client'

const views = [{ id: 'all', name: '全部动态', icon: Inbox }, { id: 'today', name: '今日精选', icon: Sparkles }, { id: 'unread', name: '未读', icon: Circle }, { id: 'starred', name: '已收藏', icon: Star }] as const
type View = typeof views[number]['id']
const pageSize = 30
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试'

export default function App() {
  const [sources, setSources] = useState<Source[]>([])
  const [digest, setDigest] = useState<DigestToday | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [total, setTotal] = useState(0)
  const [view, setView] = useState<View>('all')
  const [sourceId, setSourceId] = useState<number>()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [metaError, setMetaError] = useState('')
  const [fetching, setFetching] = useState(false)
  const [toast, setToast] = useState('')
  const [modal, setModal] = useState(false)
  const [pending, setPending] = useState<Set<string>>(new Set())
  const locks = useRef(new Set<string>())
  const refresh = () => setRevision(value => value + 1)
  useEffect(() => { const timer = setTimeout(() => { setQuery(search.trim()); setPage(0) }, 300); return () => clearTimeout(timer) }, [search])
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(''), 6000); return () => clearTimeout(timer) } }, [toast])
  useEffect(() => {
    let active = true
    Promise.all([api.sources(), api.digest()]).then(([s, d]) => { if (active) { setSources(s); setDigest(d); setMetaError('') } }).catch(e => { if (active) setMetaError(message(e)) })
    return () => { active = false }
  }, [revision])
  useEffect(() => {
    if (view === 'today' && !digest) { setItems([]); setTotal(0); setLoading(false); return }
    const controller = new AbortController()
    const params: ItemQuery = { source_id: sourceId, q: query || undefined, limit: pageSize, offset: page * pageSize }
    if (view === 'today') { params.min_score = 7; params.since = digest!.since_utc }
    if (view === 'unread') params.is_read = false
    if (view === 'starred') params.is_starred = true
    setLoading(true); setError('')
    api.items(params, controller.signal).then(result => { if (!controller.signal.aborted) { setItems(result.items); setTotal(result.total); if (page > 0 && result.items.length === 0) setPage(0) } }).catch(e => { if (!controller.signal.aborted) setError(message(e)) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [view, sourceId, query, page, revision, digest?.since_utc])
  async function action(key: string, work: () => Promise<void>) {
    if (locks.current.has(key)) return
    locks.current.add(key); setPending(new Set(locks.current))
    try { await work() } catch (e) { setToast(message(e)) } finally { locks.current.delete(key); setPending(new Set(locks.current)) }
  }
  async function runFetch() {
    if (fetching) return
    setFetching(true)
    try {
      const result = await api.runFetch()
      setToast(result.status === 'already_running' ? '抓取任务正在后台运行' : `抓取完成 · 处理 ${result.sources_processed} 个源，新增 ${result.new_items} 条${result.errors.length ? `，${result.errors.length} 个源失败：${result.errors.map(e => e.error).join('；')}` : ''}`)
      refresh()
    } catch (e) { setToast(message(e)) } finally { setFetching(false) }
  }
  const updateItem = (item: Item, flags: { is_read?: boolean; is_starred?: boolean }) => action(`item-${item.id}`, async () => { await api.updateItem(item.id, flags); refresh() })
  const title = views.find(v => v.id === view)!.name
  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="./"><span className="brand-icon"><Radio size={23}/></span>Info Radar<span className="brand-caption">个人信息雷达</span></a><div className="search"><Search size={17}/><input aria-label="搜索动态" placeholder="搜索标题、摘要…" value={search} onChange={e => setSearch(e.target.value)}/>{search && <button aria-label="清空搜索" onClick={() => setSearch('')}><X size={15}/></button>}</div><button className="primary" disabled={fetching} onClick={runFetch}>{fetching ? <LoaderCircle size={16} className="spin"/> : <RefreshCw size={16}/>}<span>{fetching ? '正在抓取…' : '立即抓取'}</span></button></header>
    <aside className="sidebar"><div className="section-label">工作空间</div><nav>{views.map(v => <button key={v.id} className={`nav-item ${view === v.id ? 'active' : ''}`} onClick={() => { setView(v.id); setPage(0) }}><v.icon size={18}/>{v.name}{v.id === 'today' && digest && <span className="nav-count">{digest.high_score_count}</span>}</button>)}</nav><div className="section-label source-label">信息源 <span>{sources.length.toString().padStart(2, '0')}</span></div><button className={`all-sources ${sourceId === undefined ? 'selected' : ''}`} onClick={() => { setSourceId(undefined); setPage(0) }}>全部信息源</button><div className="source-list">{sources.map(source => <div key={source.id} className={`source-row ${sourceId === source.id ? 'selected' : ''}`}><button className="source-select" onClick={() => { setSourceId(source.id); setPage(0) }}><span className={`status-dot ${source.enabled ? 'on' : ''}`}/><span><strong>{source.name}</strong><small>{relativeTime(source.last_fetched_at)}</small></span>{source.last_error && <span className="error-dot" tabIndex={0} role="img" aria-label={source.last_error} title={source.last_error}>!</span>}</button><div className="source-actions"><button disabled={pending.has(`source-${source.id}`)} onClick={() => action(`source-${source.id}`, async () => { await api.updateSource(source.id, { enabled: !source.enabled }); refresh() })} aria-label={`${source.enabled ? '停用' : '启用'} ${source.name}`}>{source.enabled ? '停用' : '启用'}</button><button aria-label={`删除 ${source.name}`} disabled={pending.has(`source-${source.id}`)} onClick={() => { if (window.confirm(`删除“${source.name}”及其采集条目？`)) void action(`source-${source.id}`, async () => { await api.deleteSource(source.id); if (sourceId === source.id) setSourceId(undefined); refresh() }) }}><Trash2 size={13}/></button></div></div>)}</div><button className="add-source" onClick={() => setModal(true)}><Plus size={16}/>添加信息源</button><div className="sidebar-footer"><span className="status-dot on"/>专注信号，过滤噪声<small>YOUR PERSONAL SIGNAL DESK</small></div></aside>
    <main><div className="eyebrow"><span/> YOUR DAILY SIGNAL</div><div className="page-heading"><div><h1>今日雷达概览</h1><p>让值得关注的信息，先一步抵达。</p></div><span className="date">{digest?.date ?? '等待同步'}</span></div>
      {metaError && <div className="error-banner" role="alert">无法同步概览或信息源。{metaError}<button onClick={refresh}>重试</button></div>}
      <div className="stats"><div className="stat"><span>今日收集 <Inbox size={18}/></span><strong>{digest?.total_today ?? '—'}<small>条动态</small></strong><p>来自你的多源信息网络</p></div><div className="stat highlight"><span>值得关注 <Sparkles size={18}/></span><strong>{digest?.high_score_count ?? '—'}<small>条精选</small></strong><p>相关性评分 ≥ 7 分</p></div><div className="stat"><span>信息源 <Activity size={18}/></span><strong>{sources.filter(s => s.enabled).length}<small>/ {sources.length} 个启用</small></strong><p>持续连接你的关注领域</p></div></div>
      <div className="list-heading"><h2>{title}<span>{loading ? '…' : total}</span></h2><span>{sourceId ? sources.find(s => s.id === sourceId)?.name : '全部信息源'} · 按相关性排序</span></div>
      {error ? <div className="empty" role="alert"><Radio size={32}/><h3>暂时无法连接信息雷达</h3><p>请确认后端服务已启动。{error}</p><button className="primary" onClick={refresh}>重试</button></div> : loading ? <div className="empty" role="status"><LoaderCircle className="spin"/><p>正在接收信号…</p></div> : items.length === 0 ? <div className="empty"><Inbox size={34}/><h3>这里还没有动态</h3><p>{query ? '尝试其他关键词，或切换筛选条件。' : '添加你关注的信息源，点击立即抓取，开始接收新动态。'}</p><button onClick={refresh}>刷新列表</button></div> : <div className="item-list">{items.map(item => <article key={item.id} className={`item ${item.is_read ? 'read' : ''}`}><div className={`score ${item.score >= 8 ? 'high' : item.score <= 4 ? 'low' : ''}`}>{item.score}<small>相关度</small></div><div className="item-content"><a href={/^https?:\/\//i.test(item.url) ? item.url : undefined} target="_blank" rel="noopener noreferrer" onClick={() => { if (!item.is_read) void updateItem(item, { is_read: true }) }}>{!item.is_read && <span className="unread-dot"/>}{item.title}<ArrowUpRight size={15}/></a>{item.summary.trim() && <p className="summary">{item.summary}</p>}<div className="item-meta"><strong>{item.source_name}</strong><span>·</span><time dateTime={item.published_at ?? item.fetched_at}>{relativeTime(item.published_at ?? item.fetched_at)}</time>{item.tags.map((tag, i) => <span className="tag" key={`${tag}-${i}`}>{tag}</span>)}</div></div><div className="item-actions"><button className={item.is_starred ? 'starred' : ''} disabled={pending.has(`item-${item.id}`)} aria-label={item.is_starred ? '取消收藏' : '收藏'} aria-pressed={item.is_starred} onClick={() => updateItem(item, { is_starred: !item.is_starred })}><Star size={18} fill={item.is_starred ? 'currentColor' : 'none'}/></button><button title={item.is_read ? '标为未读' : '标为已读'} aria-label={item.is_read ? '标为未读' : '标为已读'} disabled={pending.has(`item-${item.id}`)} aria-pressed={item.is_read} onClick={() => updateItem(item, { is_read: !item.is_read })}><Check size={18}/></button></div></article>)}</div>}
      {!error && total > pageSize && <div className="pagination"><button disabled={page === 0 || loading} onClick={() => setPage(p => p - 1)}><ChevronLeft size={16}/>上一页</button><span>{page + 1} / {Math.ceil(total / pageSize)}</span><button disabled={(page + 1) * pageSize >= total || loading} onClick={() => setPage(p => p + 1)}>下一页<ChevronRight size={16}/></button></div>}
      <footer className="main-footer">INFO RADAR <span>把注意力留给真正重要的事</span></footer>
    </main>
    {toast && <div className="toast" role="status">{toast}<button aria-label="关闭提示" onClick={() => setToast('')}><X size={16}/></button></div>}
    {modal && <SourceModal onClose={() => setModal(false)} onCreated={() => { setModal(false); refresh(); setToast('信息源已添加') }}/>}</div>
}

function SourceModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [type, setType] = useState<SourceType>('rss')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [repo, setRepo] = useState('')
  const [limit, setLimit] = useState(30)
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) { setError('请输入信息源名称'); return }
    if (type === 'github_releases' && !/^[\w.-]+\/[\w.-]+$/.test(repo.trim())) { setError('仓库格式应为 owner/repo'); return }
    setSaving(true); setError('')
    try { await api.createSource({ name: name.trim(), type, enabled, config: type === 'rss' ? { url: url.trim() } : type === 'github_releases' ? { repo: repo.trim() } : { limit } }); onCreated() } catch (e) { setError(message(e)) } finally { setSaving(false) }
  }
  return <dialog ref={dialog} className="modal" aria-labelledby="modal-title" onCancel={e => { e.preventDefault(); if (!saving) onClose() }}><form onSubmit={submit}><div className="modal-heading"><h2 id="modal-title">添加信息源</h2><button type="button" aria-label="关闭" disabled={saving} onClick={onClose}><X size={20}/></button></div><p>连接你的下一个信息信号。</p><label>名称<input autoFocus required maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="例如：技术周刊"/></label><label>类型<select value={type} onChange={e => setType(e.target.value as SourceType)}><option value="rss">RSS / Atom 订阅</option><option value="github_releases">GitHub Releases</option><option value="hackernews">Hacker News</option></select></label>{type === 'rss' && <label>订阅地址<input type="url" pattern="https?://.*" required value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.com/feed.xml"/></label>}{type === 'github_releases' && <label>仓库<input required value={repo} onChange={e => setRepo(e.target.value)} placeholder="owner/repo"/></label>}{type === 'hackernews' && <label>抓取条数<input type="number" min={1} max={200} required value={limit} onChange={e => setLimit(Number(e.target.value))}/></label>}<label className="checkbox"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)}/>添加后启用</label>{error && <p role="alert" className="form-error">{error}</p>}<div className="modal-footer"><button type="button" disabled={saving} onClick={onClose}>取消</button><button className="primary" disabled={saving}>{saving && <LoaderCircle size={16} className="spin"/>}{saving ? '添加中…' : '添加信息源'}</button></div></form></dialog>
}
