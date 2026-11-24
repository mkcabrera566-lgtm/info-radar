import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Flame,
  GitBranch,
  Inbox,
  LoaderCircle,
  Plus,
  Radio,
  RefreshCw,
  Rss,
  Search,
  Sparkles,
  Star,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react'
import {
  api,
  relativeTime,
  type DigestToday,
  type Item,
  type ItemQuery,
  type Source,
  type SourceType,
} from './api/client'

const VIEWS = [
  { id: 'all', name: '全部动态', icon: Inbox },
  { id: 'today', name: '今日精选', icon: Sparkles },
  { id: 'unread', name: '未读', icon: Circle },
  { id: 'starred', name: '已收藏', icon: Star },
] as const

type View = (typeof VIEWS)[number]['id']

const PAGE_SIZE = 30

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : '操作失败，请重试'

function SourceTypeIcon({ type, size = 15 }: { type: SourceType; size?: number }) {
  if (type === 'github_trending') return <TrendingUp size={size} className="shrink-0 text-[#137333]" />
  if (type === 'github_releases') return <GitBranch size={size} className="shrink-0 text-[#444746]" />
  if (type === 'hackernews') return <Flame size={size} className="shrink-0 text-[#ea8600]" />
  return <Rss size={size} className="shrink-0 text-[#1a73e8]" />
}

function sourceTypeLabel(type: SourceType) {
  if (type === 'github_trending') return 'GitHub 热门项目'
  if (type === 'github_releases') return 'GitHub Releases'
  if (type === 'hackernews') return 'Hacker News'
  return 'RSS / Atom'
}

function scoreBadgeStyle(score: number) {
  if (score >= 8) {
    return 'bg-[#e6f4ea] text-[#137333]'
  }
  if (score >= 5) {
    return 'bg-[#e8f0fe] text-[#1967d2]'
  }
  return 'bg-[#f1f3f4] text-[#5f6368]'
}

export default function App() {
  const [sources, setSources] = useState<Source[]>([])
  const [digest, setDigest] = useState<DigestToday | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [total, setTotal] = useState(0)
  const [view, setView] = useState<View>('all')
  const [category, setCategory] = useState<string>()
  const [sourceId, setSourceId] = useState<number>()
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [metaError, setMetaError] = useState('')
  const [fetching, setFetching] = useState(false)
  const [toast, setToast] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [pending, setPending] = useState<Set<string>>(new Set())
  const locks = useRef(new Set<string>())

  const refresh = () => setRevision((v) => v + 1)

  // 300ms search debounce
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  // Auto-hide toast
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 5000)
    return () => clearTimeout(timer)
  }, [toast])

  // Load sources & today digest
  useEffect(() => {
    let active = true
    Promise.all([api.sources(), api.digest()])
      .then(([s, d]) => {
        if (!active) return
        setSources(s)
        setDigest(d)
        setMetaError('')
      })
      .catch((e) => {
        if (active) setMetaError(getErrorMessage(e))
      })
    return () => {
      active = false
    }
  }, [revision])

  // Load items list
  useEffect(() => {
    if (view === 'today' && !digest) {
      setItems([])
      setTotal(0)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    const params: ItemQuery = {
      source_id: sourceId,
      category,
      q: query || undefined,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    }
    if (view === 'today') {
      params.min_score = 7
      params.since = digest!.since_utc
    }
    if (view === 'unread') params.is_read = false
    if (view === 'starred') params.is_starred = true

    setLoading(true)
    setError('')
    api
      .items(params, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setItems(result.items)
        setTotal(result.total)
        if (page > 0 && result.items.length === 0) setPage(0)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(getErrorMessage(e))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [view, sourceId, category, query, page, revision, digest?.since_utc])

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? items[0] ?? null,
    [items, selectedItemId],
  )

  async function runAction(key: string, work: () => Promise<void>) {
    if (locks.current.has(key)) return
    locks.current.add(key)
    setPending(new Set(locks.current))
    try {
      await work()
    } catch (e) {
      setToast(getErrorMessage(e))
    } finally {
      locks.current.delete(key)
      setPending(new Set(locks.current))
    }
  }

  async function handleRunFetch() {
    if (fetching) return
    setFetching(true)
    try {
      const result = await api.runFetch()
      if (result.status === 'already_running') {
        setToast('抓取任务正在后台运行')
      } else {
        const errPart = result.errors.length
          ? `，${result.errors.length} 个源失败`
          : ''
        setToast(
          `抓取完成 · 处理 ${result.sources_processed} 个源，新增 ${result.new_items} 条${errPart}`,
        )
      }
      refresh()
    } catch (e) {
      setToast(getErrorMessage(e))
    } finally {
      setFetching(false)
    }
  }

  const handleUpdateItem = (
    item: Item,
    flags: { is_read?: boolean; is_starred?: boolean },
  ) =>
    runAction(`item-${item.id}`, async () => {
      const updated = await api.updateItem(item.id, flags)
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
      refresh()
    })

  const handleSelectItem = (item: Item) => {
    setSelectedItemId(item.id)
    if (!item.is_read) {
      void handleUpdateItem(item, { is_read: true })
    }
  }

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setToast('原文链接已复制')
    } catch {
      setToast('复制失败，请手动复制')
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (modalOpen || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      const target = event.target as HTMLElement | null
      if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')) return
      const index = items.findIndex((item) => item.id === selectedItem?.id)
      if (event.key.toLowerCase() === 'j' && index < items.length - 1) handleSelectItem(items[index + 1])
      if (event.key.toLowerCase() === 'k' && index > 0) handleSelectItem(items[index - 1])
      if (event.key.toLowerCase() === 's' && selectedItem) { event.preventDefault(); void handleUpdateItem(selectedItem, { is_starred: !selectedItem.is_starred }) }
      if (event.key.toLowerCase() === 'o' && selectedItem && /^https?:\/\//i.test(selectedItem.url)) window.open(selectedItem.url, '_blank', 'noopener,noreferrer')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const activeViewName = VIEWS.find((v) => v.id === view)!.name
  const activeSource = sources.find((s) => s.id === sourceId)
  const enabledCount = sources.filter((s) => s.enabled).length

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f8fafd] text-[#1f1f1f]">
      {/* Google Workspace Style Top Bar */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 px-5">
        {/* Left Brand */}
        <a
          href="./"
          className="flex w-[228px] shrink-0 items-center gap-3 rounded-full py-1.5 pr-3 transition-colors hover:bg-[#e9eef6]/60"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0b57d0] text-white shadow-xs">
            <Radio size={19} />
          </div>
          <div className="flex flex-col leading-tight">
            <span className="text-[18px] font-medium tracking-[-0.02em] text-[#1f1f1f]">
              Info Radar
            </span>
            <span className="text-[11px] text-[#5f6368]">个人信息雷达</span>
          </div>
        </a>

        {/* Center Google Pill Search Bar */}
        <div className="flex max-w-[580px] flex-1 items-center gap-3 rounded-full bg-[#e9eef6] px-4 py-2.5 text-[#444746] transition-all focus-within:bg-white focus-within:shadow-[0_1px_6px_rgba(32,33,36,0.18)]">
          <Search size={18} className="shrink-0 text-[#5f6368]" />
          <input
            aria-label="搜索动态"
            className="w-full bg-transparent text-[14px] text-[#1f1f1f] placeholder-[#5f6368] outline-none"
            placeholder="搜索标题、AI 摘要或关键词…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearch('')}
              className="flex h-6 w-6 items-center justify-center rounded-full text-[#5f6368] hover:bg-[#e3e7ed]"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Right Primary Actions */}
        <div className="flex shrink-0 items-center gap-3">
          {digest && (
            <div className="hidden items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[12px] text-[#444746] ring-1 ring-[#e3e7ed] xl:flex">
              <span className="text-[#5f6368]">{digest.date}</span>
              <span className="text-[#dadce0]">|</span>
              <span>
                今日 <strong className="font-semibold text-[#1f1f1f]">{digest.total_today}</strong>
              </span>
              <span className="text-[#dadce0]">·</span>
              <span className="text-[#137333]">
                精选 <strong className="font-semibold">{digest.high_score_count}</strong>
              </span>
            </div>
          )}

          <button
            type="button"
            disabled={fetching}
            onClick={handleRunFetch}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#0b57d0] px-5 text-[13px] font-medium text-white shadow-xs transition-all hover:bg-[#0842a0] hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60"
          >
            {fetching ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <RefreshCw size={15} />
            )}
            <span>{fetching ? '正在抓取…' : '立即抓取'}</span>
          </button>
        </div>
      </header>

      {/* 3-Pane Workspace */}
      <div className="flex min-h-0 flex-1 gap-3 px-4 pb-4">
        {/* Pane 1: Left Navigation & Sources Rail */}
        <aside className="pane-scroll flex w-[240px] shrink-0 flex-col overflow-y-auto pr-1">
          {/* Gmail-inspired Compose / Add Source FAB */}
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mb-4 inline-flex h-12 w-fit items-center gap-3 rounded-2xl bg-[#c2e7ff] px-5 text-[14px] font-medium text-[#001d35] shadow-xs transition-all hover:bg-[#b0dfff] hover:shadow-md"
          >
            <Plus size={19} />
            <span>添加信息源</span>
          </button>

          {/* Primary Views */}
          <nav className="flex flex-col gap-0.5" aria-label="视图切换">
            {VIEWS.map((v) => {
              const Icon = v.icon
              const isActive = view === v.id
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setView(v.id)
                    setPage(0)
                  }}
                  className={`flex h-9 w-full items-center gap-3 rounded-full px-4 text-[13.5px] transition-colors ${
                    isActive
                      ? 'bg-[#d3e3fd] font-semibold text-[#041e49]'
                      : 'text-[#444746] hover:bg-[#e9eef6]'
                  }`}
                >
                  <Icon
                    size={17}
                    className={isActive ? 'text-[#0b57d0]' : 'text-[#5f6368]'}
                  />
                  <span>{v.name}</span>
                  {v.id === 'today' && digest && (
                    <span
                      className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        isActive
                          ? 'bg-[#0b57d0] text-white'
                          : 'bg-[#e3e7ed] text-[#444746]'
                      }`}
                    >
                      {digest.high_score_count}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* Sources Section */}
          <div className="mt-6 flex items-center justify-between px-4 pb-2">
            <span className="text-[11px] font-semibold tracking-wider text-[#5f6368] uppercase">
              信息源 ({enabledCount}/{sources.length})
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setSourceId(undefined)
              setCategory(undefined)
              setPage(0)
            }}
            className={`mb-1 flex h-8 w-full items-center gap-2.5 rounded-full px-4 text-[13px] transition-colors ${
              sourceId === undefined && !category
                ? 'bg-[#e8f0fe] font-medium text-[#1967d2]'
                : 'text-[#444746] hover:bg-[#e9eef6]'
            }`}
          >
            <Radio size={14} />
            <span>全部信息源</span>
          </button>

          <div className="flex flex-col gap-0.5">
            {Array.from(new Set(sources.map((source) => source.category))).map((group) => (
              <div key={group}>
                <button
                  type="button"
                  onClick={() => {
                    setCategory(group)
                    setSourceId(undefined)
                    setPage(0)
                  }}
                  className={`mt-2 mb-0.5 flex w-full items-center justify-between rounded-full px-4 py-1.5 text-left text-[12px] font-semibold transition-colors ${
                    category === group
                      ? 'bg-[#e8f0fe] text-[#1967d2]'
                      : 'text-[#5f6368] hover:bg-[#e9eef6]'
                  }`}
                >
                  <span className="truncate">{group}</span>
                  <span className="rounded-full bg-[#f0f4f9] px-1.5 py-0.5 text-[10.5px] font-medium text-[#5f6368]">
                    {sources.filter((source) => source.category === group).length}
                  </span>
                </button>
                {sources.filter((source) => source.category === group).map((source) => {
              const isSelected = sourceId === source.id
              const isBusy = pending.has(`source-${source.id}`)
              return (
                <div
                  key={source.id}
                  className={`group flex items-center rounded-2xl px-3 py-2 transition-colors ${
                    isSelected
                      ? 'bg-[#e8f0fe] text-[#041e49]'
                      : 'hover:bg-[#e9eef6]/80'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSourceId(source.id)
                      setCategory(undefined)
                      setPage(0)
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <SourceTypeIcon type={source.type} size={15} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`truncate text-[13px] ${
                            source.enabled
                              ? 'font-medium text-[#1f1f1f]'
                              : 'text-[#80868b] line-through'
                          }`}
                        >
                          {source.name}
                        </span>
                        {source.last_error && (
                          <span
                            title={source.last_error}
                            aria-label={source.last_error}
                            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#fce8e6] text-[10px] font-bold text-[#c5221f]"
                          >
                            !
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#5f6368]">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            source.enabled ? 'bg-[#1e8e3e]' : 'bg-[#bdc1c6]'
                          }`}
                        />
                        <span className="truncate">
                          {relativeTime(source.last_fetched_at)}
                        </span>
                      </div>
                    </div>
                  </button>

                  {/* Hover-revealed clean source actions */}
                  <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`${source.enabled ? '停用' : '启用'} ${source.name}`}
                      onClick={() =>
                        runAction(`source-${source.id}`, async () => {
                          await api.updateSource(source.id, {
                            enabled: !source.enabled,
                          })
                          refresh()
                        })
                      }
                      className="rounded-full px-2 py-1 text-[11px] font-medium text-[#444746] hover:bg-white"
                    >
                      {source.enabled ? '停用' : '启用'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`删除 ${source.name}`}
                      onClick={() => {
                        if (window.confirm(`删除“${source.name}”及其采集条目？`)) {
                          void runAction(`source-${source.id}`, async () => {
                            await api.deleteSource(source.id)
                            if (sourceId === source.id) setSourceId(undefined)
                            refresh()
                          })
                        }
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-[#5f6368] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              )
                })}
              </div>
            ))}
          </div>
        </aside>

        {/* Pane 2: Middle Feed Stream */}
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[22px] bg-white ring-1 ring-[#e3e7ed]/80">
          {/* Feed Sticky Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-[#edf1f7] px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <h1 className="text-[16px] font-semibold text-[#1f1f1f]">
                {activeViewName}
              </h1>
              <span className="rounded-full bg-[#f0f4f9] px-2.5 py-0.5 text-[12px] font-medium text-[#444746]">
                {loading ? '…' : total}
              </span>
              {category && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[12px] font-medium text-[#1967d2]">
                  {category}
                  <button
                    type="button"
                    aria-label="清除领域筛选"
                    onClick={() => {
                      setCategory(undefined)
                      setPage(0)
                    }}
                    className="rounded-full p-0.5 hover:bg-[#d2e3fc]"
                  >
                    <X size={12} />
                  </button>
                </span>
              )}
              {activeSource && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[12px] font-medium text-[#1967d2]">
                  {activeSource.name}
                  <button
                    type="button"
                    aria-label="清除信息源筛选"
                    onClick={() => {
                      setSourceId(undefined)
                      setPage(0)
                    }}
                    className="rounded-full p-0.5 hover:bg-[#d2e3fc]"
                  >
                    <X size={12} />
                  </button>
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              <button
                type="button"
                disabled={pending.has('resummarize')}
                onClick={() =>
                  void runAction('resummarize', async () => {
                    const res = await api.resummarize({
                      limit: 15,
                      min_score: 7,
                      category,
                    })
                    setToast(
                      `中文摘要刷新完成 · 更新 ${res.updated} 条${res.failed ? `，${res.failed} 条跳过` : ''}`,
                    )
                    refresh()
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full bg-[#f0f4f9] px-3 py-1 text-[12px] font-medium text-[#0b57d0] transition-colors hover:bg-[#d3e3fd] disabled:opacity-50"
              >
                {pending.has('resummarize') ? (
                  <LoaderCircle size={13} className="spin" />
                ) : (
                  <Sparkles size={13} />
                )}
                <span>{pending.has('resummarize') ? '刷新中…' : '刷新中文摘要'}</span>
              </button>
              <span className="hidden text-[12px] text-[#5f6368] sm:inline">
                按相关性排序
              </span>
            </div>
          </div>

          {/* Meta Error Alert */}
          {metaError && (
            <div
              role="alert"
              className="mx-4 mt-3 flex items-center justify-between rounded-xl bg-[#fce8e6] px-3.5 py-2.5 text-[12.5px] text-[#c5221f]"
            >
              <span>无法同步概览或信息源：{metaError}</span>
              <button
                type="button"
                onClick={refresh}
                className="font-semibold underline"
              >
                重试
              </button>
            </div>
          )}

          {/* Compact Metric Strip */}
          <div className="grid shrink-0 grid-cols-3 gap-2.5 border-b border-[#f1f3f4] px-5 py-3">
            <div className="rounded-2xl bg-[#f8fafd] px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-[#5f6368]">今日收集</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-[20px] font-semibold tracking-tight text-[#1f1f1f]">
                  {digest?.total_today ?? '—'}
                </span>
                <span className="text-[11px] text-[#5f6368]">条</span>
              </div>
            </div>
            <div className="rounded-2xl bg-[#e6f4ea]/65 px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-[#137333]">值得关注</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-[20px] font-semibold tracking-tight text-[#137333]">
                  {digest?.high_score_count ?? '—'}
                </span>
                <span className="text-[11px] text-[#137333]/80">≥ 7 分</span>
              </div>
            </div>
            <div className="rounded-2xl bg-[#f8fafd] px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-[#5f6368]">活跃信息源</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-[20px] font-semibold tracking-tight text-[#1f1f1f]">
                  {enabledCount}
                </span>
                <span className="text-[11px] text-[#5f6368]">/ {sources.length}</span>
              </div>
            </div>
          </div>

          {/* Scrollable Items List */}
          <div className="pane-scroll flex-1 overflow-y-auto">
            {error ? (
              <div
                role="alert"
                className="flex h-full flex-col items-center justify-center gap-3 px-6 py-12 text-center"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fce8e6] text-[#c5221f]">
                  <Radio size={24} />
                </div>
                <h3 className="text-[15px] font-semibold text-[#1f1f1f]">
                  暂时无法连接后端服务
                </h3>
                <p className="max-w-xs text-[13px] text-[#5f6368]">{error}</p>
                <button
                  type="button"
                  onClick={refresh}
                  className="mt-1 rounded-full bg-[#0b57d0] px-5 py-2 text-[13px] font-medium text-white hover:bg-[#0842a0]"
                >
                  重新连接
                </button>
              </div>
            ) : loading ? (
              <div
                role="status"
                className="flex h-full flex-col items-center justify-center gap-3 text-[#5f6368]"
              >
                <LoaderCircle size={24} className="spin text-[#0b57d0]" />
                <span className="text-[13px]">正在同步雷达信号…</span>
              </div>
            ) : items.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f0f4f9] text-[#0b57d0]">
                  <Inbox size={26} />
                </div>
                <h3 className="text-[15px] font-semibold text-[#1f1f1f]">
                  当前列表暂无动态
                </h3>
                <p className="max-w-xs text-[13px] leading-relaxed text-[#5f6368]">
                  {query
                    ? '未找到匹配该关键词的内容，试试换个词或切换视图。'
                    : '点击下方按钮立即拉取已启用的信息源，最新信号会自动按相关性排序。'}
                </p>
                <div className="mt-2 flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={fetching}
                    onClick={handleRunFetch}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0b57d0] px-5 py-2 text-[13px] font-medium text-white hover:bg-[#0842a0] disabled:opacity-60"
                  >
                    <RefreshCw size={14} className={fetching ? 'spin' : ''} />
                    <span>{fetching ? '正在抓取…' : '立即抓取信号'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={refresh}
                    className="rounded-full bg-[#f0f4f9] px-4 py-2 text-[13px] font-medium text-[#444746] hover:bg-[#e3e7ed]"
                  >
                    刷新
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#f1f3f4]">
                {items.map((item) => {
                  const isSelected = selectedItem?.id === item.id
                  const isBusy = pending.has(`item-${item.id}`)
                  return (
                    <article
                      key={item.id}
                      onClick={() => handleSelectItem(item)}
                      className={`group relative flex cursor-pointer items-start gap-3.5 px-5 py-4 transition-colors ${
                        isSelected
                          ? 'bg-[#e8f0fe]/70'
                          : 'hover:bg-[#f8fafd]'
                      }`}
                    >
                      {/* Active left accent bar */}
                      {isSelected && (
                        <span className="absolute top-3 bottom-3 left-1 w-1 rounded-full bg-[#0b57d0]" />
                      )}

                      {/* Score Badge */}
                      <div
                        className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[14px] font-semibold tabular-nums ${scoreBadgeStyle(
                          item.score,
                        )}`}
                      >
                        {item.score}
                      </div>

                      {/* Main Info */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start gap-2">
                          {!item.is_read && (
                            <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[#0b57d0]" />
                          )}
                          <h2
                            className={`line-clamp-2 text-[14px] leading-snug ${
                              item.is_read
                                ? 'font-normal text-[#5f6368]'
                                : 'font-semibold text-[#1f1f1f]'
                            }`}
                          >
                            {item.title}
                          </h2>
                        </div>

                        {item.summary.trim() && (
                          <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-[#5f6368]">
                            {item.summary}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] text-[#5f6368]">
                          <span className="font-medium text-[#444746]">
                            {item.source_name}
                          </span>
                          <span>·</span>
                          <time dateTime={item.published_at ?? item.fetched_at}>
                            {relativeTime(item.published_at ?? item.fetched_at)}
                          </time>
                          {item.tags.slice(0, 3).map((tag, idx) => (
                            <span
                              key={`${tag}-${idx}`}
                              className="rounded-md bg-[#f0f4f9] px-1.5 py-0.5 text-[10.5px] text-[#444746]"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Quick Action Icons */}
                      <div
                        className="flex shrink-0 flex-col items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={isBusy}
                          aria-label={item.is_starred ? '取消收藏' : '收藏'}
                          aria-pressed={item.is_starred}
                          onClick={() =>
                            handleUpdateItem(item, { is_starred: !item.is_starred })
                          }
                          className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[#e3e7ed]/70 ${
                            item.is_starred
                              ? 'text-[#f9ab00]'
                              : 'text-[#9aa0a6] opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <Star
                            size={16}
                            fill={item.is_starred ? 'currentColor' : 'none'}
                          />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          title={item.is_read ? '标为未读' : '标为已读'}
                          aria-label={item.is_read ? '标为未读' : '标为已读'}
                          aria-pressed={item.is_read}
                          onClick={() =>
                            handleUpdateItem(item, { is_read: !item.is_read })
                          }
                          className="flex h-7 w-7 items-center justify-center rounded-full text-[#9aa0a6] opacity-0 transition-colors hover:bg-[#e3e7ed]/70 hover:text-[#1f1f1f] group-hover:opacity-100"
                        >
                          <Check size={15} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </div>

          {/* Pagination Bar */}
          {!error && total > PAGE_SIZE && (
            <div className="flex shrink-0 items-center justify-between border-t border-[#edf1f7] px-5 py-2.5 text-[12.5px] text-[#5f6368]">
              <button
                type="button"
                disabled={page === 0 || loading}
                onClick={() => setPage((p) => p - 1)}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 hover:bg-[#f0f4f9] disabled:opacity-40"
              >
                <ChevronLeft size={15} />
                上一页
              </button>
              <span>
                第 {page + 1} / {Math.ceil(total / PAGE_SIZE)} 页
              </span>
              <button
                type="button"
                disabled={(page + 1) * PAGE_SIZE >= total || loading}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 hover:bg-[#f0f4f9] disabled:opacity-40"
              >
                下一页
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </section>

        {/* Pane 3: Right Reader & AI Summary Panel */}
        <aside className="hidden w-[42%] max-w-[540px] min-w-[360px] flex-col overflow-hidden rounded-[22px] bg-white ring-1 ring-[#e3e7ed]/80 lg:flex">
          {selectedItem ? (
            <>
              {/* Reader Action Toolbar */}
              <div className="flex shrink-0 items-center justify-between border-b border-[#edf1f7] px-5 py-3">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={pending.has(`item-${selectedItem.id}`)}
                    onClick={() =>
                      handleUpdateItem(selectedItem, {
                        is_starred: !selectedItem.is_starred,
                      })
                    }
                    className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-colors ${
                      selectedItem.is_starred
                        ? 'bg-[#fef7e0] text-[#b06000]'
                        : 'text-[#444746] hover:bg-[#f0f4f9]'
                    }`}
                  >
                    <Star
                      size={15}
                      fill={selectedItem.is_starred ? 'currentColor' : 'none'}
                    />
                    <span>{selectedItem.is_starred ? '已收藏' : '收藏'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={pending.has(`item-${selectedItem.id}`)}
                    onClick={() =>
                      handleUpdateItem(selectedItem, {
                        is_read: !selectedItem.is_read,
                      })
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium text-[#444746] transition-colors hover:bg-[#f0f4f9]"
                  >
                    <CheckCheck size={15} />
                    <span>{selectedItem.is_read ? '标为未读' : '标为已读'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyUrl(selectedItem.url)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#444746] transition-colors hover:bg-[#f0f4f9]"
                    title="复制链接"
                    aria-label="复制链接"
                  >
                    <Copy size={14} />
                  </button>
                </div>

                {/^https?:\/\//i.test(selectedItem.url) && (
                  <a
                    href={selectedItem.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3.5 text-[12.5px] font-medium text-[#1967d2] transition-colors hover:bg-[#d2e3fc]"
                  >
                    <span>阅读原文</span>
                    <ArrowUpRight size={14} />
                  </a>
                )}
              </div>

              {/* Reader Body */}
              <div className="pane-scroll flex-1 overflow-y-auto px-7 py-6">
                {/* Source & Time Meta */}
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#5f6368]">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f0f4f9] px-2.5 py-1 font-medium text-[#444746]">
                    <SourceTypeIcon type={selectedItem.source_type} size={13} />
                    {selectedItem.source_name}
                  </span>
                  <span>·</span>
                  <span>{sourceTypeLabel(selectedItem.source_type)}</span>
                  <span>·</span>
                  <time
                    dateTime={selectedItem.published_at ?? selectedItem.fetched_at}
                  >
                    {relativeTime(
                      selectedItem.published_at ?? selectedItem.fetched_at,
                    )}
                  </time>
                </div>

                {/* Title */}
                <h2 className="mt-4 text-[21px] leading-[1.4] font-semibold tracking-[-0.015em] text-[#1f1f1f]">
                  {selectedItem.title}
                </h2>

                {/* Score & Tags Row */}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ${scoreBadgeStyle(
                      selectedItem.score,
                    )}`}
                  >
                    <Sparkles size={13} />
                    相关性 {selectedItem.score} / 10
                  </span>
                  {selectedItem.tags.map((tag, i) => (
                    <span
                      key={`${tag}-${i}`}
                      className="rounded-full bg-[#f0f4f9] px-3 py-1 text-[12px] text-[#444746]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>

                {/* Gemini-style AI Summary Card */}
                <div className="mt-6 rounded-2xl bg-[#f0f4f9] p-5">
                  <div className="flex items-center gap-2 text-[12px] font-semibold text-[#0b57d0]">
                    <Sparkles size={15} />
                    <span>AI 摘要与要点</span>
                  </div>
                  <p className="mt-2.5 text-[14px] leading-[1.75] whitespace-pre-line text-[#1f1f1f]">
                    {selectedItem.summary.trim()
                      ? selectedItem.summary
                      : '该条目暂无摘要，点击右上角“阅读原文”直接查看完整内容。'}
                  </p>
                </div>

                <div className="mt-5 rounded-2xl bg-[#e8f0fe]/75 p-5">
                  <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-[#0b57d0]">
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles size={15} />
                      <span>AI 深度解读</span>
                    </span>
                    <button
                      type="button"
                      disabled={pending.has(`analysis-${selectedItem.id}`)}
                      onClick={() =>
                        void runAction(`analysis-${selectedItem.id}`, async () => {
                          const updated = await api.analyzeItem(
                            selectedItem.id,
                            !!selectedItem.deep_analysis,
                          )
                          setItems((prev) =>
                            prev.map((it) => (it.id === updated.id ? updated : it)),
                          )
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#0b57d0] shadow-xs transition-colors hover:bg-[#f8fafd] disabled:opacity-50"
                    >
                      {pending.has(`analysis-${selectedItem.id}`) && (
                        <LoaderCircle size={13} className="spin" />
                      )}
                      <span>
                        {pending.has(`analysis-${selectedItem.id}`)
                          ? '解读中…'
                          : selectedItem.deep_analysis
                            ? '重新解读'
                            : 'AI 深度解读'}
                      </span>
                    </button>
                  </div>
                  {selectedItem.deep_analysis ? (
                    <p className="mt-3 whitespace-pre-line text-[14px] leading-[1.8] text-[#1f1f1f]">
                      {selectedItem.deep_analysis}
                    </p>
                  ) : (
                    <p className="mt-2.5 text-[13px] text-[#444746]">
                      点击右上角「AI 深度解读」，立即生成核心结论、关键要点与关注理由。
                    </p>
                  )}
                </div>
                {/* Link Preview Box */}
                {/^https?:\/\//i.test(selectedItem.url) && (
                  <a
                    href={selectedItem.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-5 flex items-center justify-between gap-3 rounded-2xl border border-[#e3e7ed] px-4 py-3.5 transition-colors hover:border-[#c2e7ff] hover:bg-[#f8fafd]"
                  >
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-[#1f1f1f]">
                        前往原始来源页面
                      </div>
                      <div className="mt-0.5 truncate text-[12px] text-[#5f6368]">
                        {selectedItem.url}
                      </div>
                    </div>
                    <ArrowUpRight size={17} className="shrink-0 text-[#0b57d0]" />
                  </a>
                )}
              </div>
            </>
          ) : (
            /* Refined NotebookLM-style Empty Reader State */
            <div className="flex h-full flex-col items-center justify-center px-8 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#f0f4f9] text-[#0b57d0]">
                <BookOpen size={28} />
              </div>
              <h3 className="mt-5 text-[16px] font-semibold text-[#1f1f1f]">
                阅读与 AI 摘要面板
              </h3>
              <p className="mt-2 max-w-[280px] text-[13px] leading-relaxed text-[#5f6368]">
                在中间动态流中点击任意条目，即可在这里沉浸阅读 AI 摘要、兴趣评分与原文入口。
              </p>
              <div className="mt-6 w-full max-w-[280px] rounded-2xl bg-[#f8fafd] p-4 text-left text-[12px] text-[#444746]">
                <div className="font-semibold text-[#1f1f1f]">当前雷达状态</div>
                <div className="mt-2 flex justify-between">
                  <span className="text-[#5f6368]">启用信息源</span>
                  <span className="font-medium">{enabledCount} 个</span>
                </div>
                <div className="mt-1.5 flex justify-between">
                  <span className="text-[#5f6368]">今日日期</span>
                  <span className="font-medium">{digest?.date ?? '—'}</span>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Material 3 Snackbar Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3 rounded-full bg-[#303134] px-5 py-2.5 text-[13px] text-white shadow-lg"
        >
          <span>{toast}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setToast('')}
            className="flex h-5 w-5 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {modalOpen && (
        <SourceModal
          onClose={() => setModalOpen(false)}
          onCreated={() => {
            setModalOpen(false)
            refresh()
            setToast('信息源已添加')
          }}
        />
      )}
    </div>
  )
}

function SourceModal({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: () => void
}) {
  const [type, setType] = useState<SourceType>('rss')
  const [name, setName] = useState('')
  const [category, setCategory] = useState('未分类')
  const [url, setUrl] = useState('')
  const [repo, setRepo] = useState('')
  const [limit, setLimit] = useState(30)
  const [days, setDays] = useState(7)
  const [language, setLanguage] = useState('')
  const [trendingLimit, setTrendingLimit] = useState(15)
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    dialogRef.current?.showModal()
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) {
      setError('请输入信息源名称')
      return
    }
    if (type === 'github_releases' && !/^[\w.-]+\/[\w.-]+$/.test(repo.trim())) {
      setError('仓库格式应为 owner/repo')
      return
    }
    setSaving(true)
    setError('')
    try {
      await api.createSource({
        name: name.trim(),
        category: category.trim() || '未分类',
        type,
        enabled,
        config:
          type === 'rss'
            ? { url: url.trim() }
            : type === 'github_releases'
              ? { repo: repo.trim() }
              : type === 'github_trending'
                ? { days, language: language.trim(), limit: trendingLimit }
                : { limit },
      })
      onCreated()
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) onClose()
      }}
      className="m3-dialog m-auto w-[440px] max-w-[calc(100vw-32px)] rounded-[28px] border-0 bg-white p-7 text-[#1f1f1f] shadow-2xl"
    >
      <form onSubmit={handleSubmit}>
        <div className="flex items-center justify-between">
          <h2 id="modal-title" className="text-[20px] font-medium text-[#1f1f1f]">
            添加信息源
          </h2>
          <button
            type="button"
            aria-label="关闭"
            disabled={saving}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#5f6368] hover:bg-[#f0f4f9]"
          >
            <X size={18} />
          </button>
        </div>
        <p className="mt-1 text-[13px] text-[#5f6368]">
          支持 RSS 订阅、GitHub Releases、GitHub 热门项目与 Hacker News。
        </p>

        <div className="mt-5 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
            名称
            <input
              autoFocus
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：阮一峰科技周刊"
              className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
            所属领域
            <input
              list="category-presets"
              maxLength={40}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="例如：政治经济 / AI 论文/博客 / GitHub 热门"
              className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
            />
            <datalist id="category-presets">
              <option value="政治经济" />
              <option value="AI 论文/博客" />
              <option value="GitHub 热门" />
              <option value="未分类" />
            </datalist>
          </label>

          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
            类型
            <select
              value={type}
              onChange={(e) => setType(e.target.value as SourceType)}
              className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
            >
              <option value="rss">RSS / Atom 订阅</option>
              <option value="github_releases">GitHub Releases</option>
              <option value="github_trending">GitHub 热门项目</option>
              <option value="hackernews">Hacker News</option>
            </select>
          </label>

          {type === 'rss' && (
            <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
              订阅地址
              <input
                type="url"
                pattern="https?://.*"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/feed.xml"
                className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
              />
            </label>
          )}

          {type === 'github_releases' && (
            <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
              仓库（owner/repo）
              <input
                required
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="fastapi/fastapi"
                className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
              />
            </label>
          )}

          {type === 'github_trending' && (
            <>
              <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
                最近创建天数
                <input
                  type="number"
                  min={1}
                  max={90}
                  required
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
                编程语言（可选）
                <input
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  placeholder="例如：Python，留空为全部语言"
                  className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
                />
              </label>
            </>
          )}

          {(type === 'hackernews' || type === 'github_trending') && (
            <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746]">
              抓取条数
              <input
                type="number"
                min={1}
                max={type === 'github_trending' ? 50 : 200}
                required
                value={type === 'github_trending' ? trendingLimit : limit}
                onChange={(e) => {
                  const value = Number(e.target.value)
                  if (type === 'github_trending') setTrendingLimit(value)
                  else setLimit(value)
                }}
                className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15"
              />
            </label>
          )}

          <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-[#444746]">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#0b57d0]"
            />
            添加后立即启用
          </label>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-[#fce8e6] px-3 py-2 text-[12.5px] text-[#c5221f]"
          >
            {error}
          </p>
        )}

        <div className="mt-7 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-full px-5 py-2 text-[13px] font-medium text-[#0b57d0] hover:bg-[#e8f0fe]"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-full bg-[#0b57d0] px-5 py-2 text-[13px] font-medium text-white hover:bg-[#0842a0] disabled:opacity-60"
          >
            {saving && <LoaderCircle size={15} className="spin" />}
            <span>{saving ? '添加中…' : '添加信息源'}</span>
          </button>
        </div>
      </form>
    </dialog>
  )
}
