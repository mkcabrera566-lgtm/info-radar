import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  FileDown,
  Inbox,
  Layers,
  LoaderCircle,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Star,
  X,
} from 'lucide-react'
import { api, relativeTime, type DigestToday, type Item, type ItemSortBy, type Source, type Topic } from '../api/client'
import { PAGE_SIZE, scoreBadgeStyle } from './shared'

type Props = {
  onExport: () => void
  onMarkAllRead: () => Promise<void>
  markingRead: boolean
  unreadView: boolean
  topic: Topic | undefined; onClearTopic: () => void
  dedup: boolean; onDedupChange: () => void; dedupDisabled: boolean
  sortBy: ItemSortBy; onSortChange: (value: ItemSortBy) => void
  minScore: number; onScoreChange: (value: number) => void
  timeRange: 'all' | 'today' | 'week'; onTimeChange: (value: 'all' | 'today' | 'week') => void
  todayView: boolean; tag: string | undefined; onTagClick: (tag: string) => void; onResetFilters: () => void
  sources: Source[]
  digest: DigestToday | null
  category: string | undefined
  pending: Set<string>
  refresh: () => void
  runAction: (key: string, work: () => Promise<void>) => Promise<void>
  setPage: Dispatch<SetStateAction<number>>
  setCategory: Dispatch<SetStateAction<string | undefined>>
  setSourceId: Dispatch<SetStateAction<number | undefined>>
  enabledCount: number
  selectedItem: Item | null
  handleUpdateItem: (item: Item, flags: { is_read?: boolean; is_starred?: boolean; is_dismissed?: boolean }) => Promise<void>
  handleSelectItem: (item: Item) => void
  handleRunFetch: () => Promise<void>
  setToast: Dispatch<SetStateAction<string>>
  items: Item[]
  activeViewName: string
  activeSource: Source | undefined
  loading: boolean
  total: number
  metaError: string
  error: string
  query: string
  fetching: boolean
  page: number
}

export default function FeedList({
  onExport,
  onMarkAllRead, markingRead, unreadView,
  topic, onClearTopic,
  dedup, onDedupChange, dedupDisabled,
  sortBy, onSortChange, minScore, onScoreChange, timeRange, onTimeChange, todayView, tag: activeTag, onTagClick, onResetFilters,
  category,
  pending,
  refresh,
  runAction,
  setPage,
  setCategory,
  setSourceId,
  selectedItem,
  handleUpdateItem,
  handleSelectItem,
  handleRunFetch,
  setToast,
  items,
  activeViewName,
  activeSource,
  loading,
  total,
  metaError,
  error,
  query,
  fetching,
  page,
}: Props) {
  const [expandedSources, setExpandedSources] = useState<Set<number>>(new Set())
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filterPopoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!filtersOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(event.target as Node)) {
        setFiltersOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    return () => window.removeEventListener('mousedown', onPointerDown)
  }, [filtersOpen])

  const activeFilterCount =
    (minScore !== 0 ? 1 : 0) +
    (!todayView && timeRange !== 'all' ? 1 : 0) +
    (!dedup && !dedupDisabled ? 1 : 0) +
    (activeTag ? 1 : 0)

  const headerTitle = topic ? topic.name : activeSource ? activeSource.name : category ?? activeViewName

  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[20px] bg-white ring-1 ring-[#e6e8ee] dark:bg-[#161922] dark:ring-[#272c3a]">
      {/* Clean Single-Row Sticky Header */}
      <div className="relative flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#eff1f5] px-5 py-3 dark:border-[#242938]">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-[#181a1f] dark:text-[#f3f6fc]">
            {headerTitle}
          </h1>
          <span className="shrink-0 rounded-full bg-[#f1f3f6] px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-[#6c737f] dark:bg-[#222736] dark:text-[#9aa4b8]">
            {loading ? '…' : total}
          </span>
          {topic && (
            <button
              type="button"
              aria-label="清除专题筛选"
              onClick={onClearTopic}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11.5px] font-medium text-[#0b57d0] hover:bg-[#d2e3fc] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]"
            >
              <span>专题</span>
              <X size={11} />
            </button>
          )}
          {category && (
            <button
              type="button"
              aria-label="清除领域筛选"
              onClick={() => {
                setCategory(undefined)
                setPage(0)
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11.5px] font-medium text-[#0b57d0] hover:bg-[#d2e3fc] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]"
            >
              <span>领域</span>
              <X size={11} />
            </button>
          )}
          {activeSource && (
            <button
              type="button"
              aria-label="清除信息源筛选"
              onClick={() => {
                setSourceId(undefined)
                setPage(0)
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11.5px] font-medium text-[#0b57d0] hover:bg-[#d2e3fc] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]"
            >
              <span>单源</span>
              <X size={11} />
            </button>
          )}
          {activeTag && (
            <button
              type="button"
              onClick={() => onTagClick(activeTag)}
              aria-label={`清除标签 ${activeTag}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11.5px] font-medium text-[#0b57d0] hover:bg-[#d2e3fc] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]"
            >
              <span>#{activeTag}</span>
              <X size={11} />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={onExport} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-[#5f6368] hover:bg-[#f1f3f6] dark:text-[#b5bcc9] dark:hover:bg-[#2b3142]">
            <FileDown size={15} />导出研报
          </button>
          <button type="button" onClick={() => void onMarkAllRead()}
            disabled={loading || markingRead || total === 0 || (!unreadView && !items.some(item => !item.is_read))}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs text-[#5f6368] hover:bg-[#f1f3f6] disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#b5bcc9] dark:hover:bg-[#2b3142]">
            {markingRead ? <LoaderCircle size={15} className="spin" /> : <CheckCheck size={15} />}全部已读
          </button>
          {/* Segmented Sort Control */}
          <div className="inline-flex rounded-full bg-[#f1f3f6] p-0.5 dark:bg-[#1e222e]" role="group" aria-label="排序方式">
            {([['relevance', '相关'], ['latest', '最新']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={sortBy === value}
                onClick={() => onSortChange(value)}
                className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  sortBy === value
                    ? 'bg-white text-[#181a1f] shadow-2xs dark:bg-[#2b3142] dark:text-[#f3f6fc]'
                    : 'text-[#6c737f] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Compact Filter Popover Trigger */}
          <div ref={filterPopoverRef} className="relative">
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((open) => !open)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors ${
                filtersOpen || activeFilterCount > 0
                  ? 'bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                  : 'bg-[#f1f3f6] text-[#4a4f59] hover:bg-[#e7ebf1] dark:bg-[#1e222e] dark:text-[#b5bcc9] dark:hover:bg-[#2a3040]'
              }`}
            >
              <SlidersHorizontal size={13} />
              <span>筛选</span>
              {activeFilterCount > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#0b57d0] px-1 text-[10px] font-semibold text-white dark:bg-[#2563eb]">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {filtersOpen && (
              <div
                aria-label="快捷筛选"
                className="absolute right-0 z-30 mt-2 w-[300px] rounded-2xl border border-[#e6e8ee] bg-white p-4 shadow-[0_12px_32px_rgba(15,23,42,0.12)] dark:border-[#2c3345] dark:bg-[#1c202c]"
              >
                <div className="space-y-4">
                  <div>
                    <div className="mb-2 text-[11.5px] font-semibold text-[#6c737f]">评分阈值</div>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="评分阈值">
                      {([[0, '全部评分'], [7, '≥ 7 分'], [8, '≥ 8 分']] as const).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={minScore === value}
                          onClick={() => onScoreChange(value)}
                          className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                            minScore === value
                              ? 'bg-[#dce8fc] text-[#0842a0]'
                              : 'bg-[#f1f3f6] text-[#4a4f59] hover:bg-[#e7ebf1]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-[#6c737f]">
                      <span>时间范围</span>
                      {todayView && <span className="font-normal text-[#80868b]">今日精选固定为今日</span>}
                    </div>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="时间范围">
                      {([['all', '全部时间'], ['today', '今日'], ['week', '近 7 天']] as const).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          disabled={todayView}
                          aria-pressed={(todayView ? 'today' : timeRange) === value}
                          onClick={() => onTimeChange(value)}
                          className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors disabled:cursor-default ${
                            (todayView ? 'today' : timeRange) === value
                              ? 'bg-[#dce8fc] text-[#0842a0]'
                              : 'bg-[#f1f3f6] text-[#4a4f59] hover:bg-[#e7ebf1] disabled:opacity-50'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#eff1f5] pt-3">
                    <div className="text-[12px] text-[#4a4f59]">
                      <div className="font-medium text-[#181a1f]">同链接折叠</div>
                      <div className="text-[11px] text-[#6c737f]">
                        {dedupDisabled ? '单源或收藏视图不折叠' : '合并展示多源同链接'}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-pressed={dedup}
                      disabled={dedupDisabled}
                      onClick={onDedupChange}
                      className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                        dedup ? 'bg-[#dce8fc] text-[#0842a0]' : 'bg-[#f1f3f6] text-[#4a4f59]'
                      }`}
                    >
                      {dedup ? '已开启' : '已关闭'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#eff1f5] pt-3">
                    <button
                      type="button"
                      disabled={pending.has('resummarize')}
                      onClick={() =>
                        void runAction('resummarize', async () => {
                          const res = await api.resummarize({ limit: 15, min_score: 7, category })
                          setToast(
                            `中文摘要刷新完成 · 更新 ${res.updated} 条${res.failed ? `，${res.failed} 条跳过` : ''}`,
                          )
                          refresh()
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#f1f3f6] px-3 py-1.5 text-[12px] font-medium text-[#0b57d0] hover:bg-[#e8f0fe] disabled:opacity-50"
                    >
                      {pending.has('resummarize') ? <LoaderCircle size={13} className="spin" /> : <Sparkles size={13} />}
                      <span>{pending.has('resummarize') ? '刷新中…' : '重刷中文摘要'}</span>
                    </button>

                    {(minScore !== 0 || timeRange !== 'all' || activeTag) && (
                      <button
                        type="button"
                        onClick={() => {
                          onResetFilters()
                          setFiltersOpen(false)
                        }}
                        className="text-[12px] font-medium text-[#6c737f] hover:text-[#181a1f]"
                      >
                        重置筛选
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Optional Topic Question Banner (Compact 1-Line) */}
      {topic?.question && (
        <div className="shrink-0 border-b border-[#eff1f5] bg-[#f8fafe] px-5 py-2 text-[12px] text-[#4a4f59] dark:border-[#242938] dark:bg-[#1a1f2c] dark:text-[#b5bcc9]">
          <span className="mr-1.5 font-medium text-[#0b57d0] dark:text-[#8ab4f8]">研究问题</span>
          <span title={topic.question} className="line-clamp-1 inline">{topic.question}</span>
        </div>
      )}

      {/* Meta Error Alert */}
      {metaError && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center justify-between rounded-xl bg-[#fce8e6] px-3.5 py-2 text-[12.5px] text-[#c5221f]"
        >
          <span>无法同步概览或信息源：{metaError}</span>
          <button type="button" onClick={refresh} className="font-semibold underline">
            重试
          </button>
        </div>
      )}

      {/* Scrollable Items List */}
      <div className="pane-scroll flex-1 overflow-y-auto">
        {error ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fce8e6] text-[#c5221f]">
              <Radio size={22} />
            </div>
            <h3 className="text-[15px] font-semibold text-[#181a1f]">暂时无法连接后端服务</h3>
            <p className="max-w-xs text-[13px] text-[#6c737f]">{error}</p>
            <button
              type="button"
              onClick={refresh}
              className="mt-1 rounded-full bg-[#0b57d0] px-5 py-2 text-[13px] font-medium text-white hover:bg-[#0842a0]"
            >
              重新连接
            </button>
          </div>
        ) : loading ? (
          <div role="status" className="flex h-full flex-col items-center justify-center gap-3 text-[#6c737f]">
            <LoaderCircle size={22} className="spin text-[#0b57d0]" />
            <span className="text-[13px]">正在同步雷达信号…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <div className="flex h-13 w-13 items-center justify-center rounded-2xl bg-[#f1f3f6] text-[#0b57d0]">
              <Inbox size={24} />
            </div>
            <h3 className="text-[15px] font-semibold text-[#181a1f]">当前视图暂无动态</h3>
            <p className="max-w-xs text-[13px] leading-relaxed text-[#6c737f]">
              {query
                ? '未找到匹配该关键词的内容，试试换个词或清除筛选。'
                : '点击下方按钮立即拉取已启用的信息源，最新信号会自动排序呈现。'}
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
                className="rounded-full bg-[#f1f3f6] px-4 py-2 text-[13px] font-medium text-[#4a4f59] hover:bg-[#e7ebf1]"
              >
                刷新
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#f2f4f7] dark:divide-[#232836]">
            {items.map((item) => {
              const isSelected = selectedItem?.id === item.id
              const isBusy = pending.has(`item-${item.id}`)
              const delta = item.effective_score - item.score
              return (
                <article
                  key={item.id}
                  onClick={() => handleSelectItem(item)}
                  className={`group relative cursor-pointer px-5 py-4 transition-colors ${
                    isSelected
                      ? 'bg-[#f0f5ff] dark:bg-[#1a2438]'
                      : 'hover:bg-[#f9fafc] dark:hover:bg-[#1b1f2c]'
                  }`}
                >
                  {isSelected && (
                    <span className="absolute top-3.5 bottom-3.5 left-0 w-[3px] rounded-r-full bg-[#0b57d0] dark:bg-[#6ea8fe]" />
                  )}

                  <div className="flex items-start gap-3">
                    {/* Crisp Editorial Score Pill */}
                    <div
                      title={item.score_reasons.join('\n') || `基础分 ${item.score}`}
                      className={`mt-0.5 flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg px-1.5 text-[12.5px] font-semibold tabular-nums ${scoreBadgeStyle(
                        item.effective_score,
                      )}`}
                    >
                      {item.effective_score}
                      {delta !== 0 && (
                        <span className="ml-0.5 text-[9.5px] font-medium opacity-80">
                          {delta > 0 ? `+${delta}` : delta}
                        </span>
                      )}
                    </div>

                    {/* Main Content */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-2">
                        {!item.is_read && (
                          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0b57d0] dark:bg-[#6ea8fe]" />
                        )}
                        <h2
                          className={`line-clamp-2 text-[14.5px] leading-[1.45] tracking-[-0.008em] ${
                            item.is_read
                              ? 'font-normal text-[#6c737f] dark:text-[#848d9f]'
                              : 'font-semibold text-[#181a1f] dark:text-[#f3f6fc]'
                          }`}
                        >
                          {item.title}
                        </h2>
                      </div>

                      {item.summary.trim() && (
                        <p className="mt-1.5 line-clamp-2 text-[13px] leading-[1.6] text-[#5c6370] dark:text-[#9aa4b8]">
                          {item.summary}
                        </p>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#6c737f] dark:text-[#848d9f]">
                        <span className="font-medium text-[#4a4f59] dark:text-[#b5bcc9]">{item.source_name}</span>
                        {item.has_note && <span className="rounded-full bg-[#e8f0fe] px-1.5 py-0.5 text-[10px] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">已批注</span>}
                        <span className="text-[#d0d5dd] dark:text-[#3b4254]">·</span>
                        <time dateTime={item.published_at ?? item.fetched_at}>
                          {relativeTime(item.published_at ?? item.fetched_at)}
                        </time>
                        {item.tags.slice(0, 2).map((tag, idx) => (
                          <button
                            type="button"
                            key={`${tag}-${idx}`}
                            onClick={(event) => {
                              event.stopPropagation()
                              onTagClick(tag)
                            }}
                            aria-pressed={tag.trim().toLowerCase() === activeTag?.trim().toLowerCase()}
                            className={`rounded-md px-1.5 py-0.5 text-[11px] transition-colors ${
                              tag.trim().toLowerCase() === activeTag?.trim().toLowerCase()
                                ? 'bg-[#dce8fc] font-medium text-[#0842a0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                                : 'bg-[#f1f3f6] text-[#5c6370] hover:bg-[#e6eaf0] dark:bg-[#222736] dark:text-[#9aa4b8] dark:hover:bg-[#2a3144]'
                            }`}
                          >
                            #{tag}
                          </button>
                        ))}
                        {item.duplicate_count > 1 && (
                          <button
                            type="button"
                            aria-expanded={expandedSources.has(item.id)}
                            onClick={(event) => {
                              event.stopPropagation()
                              setExpandedSources((previous) => {
                                const next = new Set(previous)
                                if (next.has(item.id)) next.delete(item.id)
                                else next.add(item.id)
                                return next
                              })
                            }}
                            className="inline-flex items-center gap-1 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11px] font-medium text-[#0b57d0] hover:bg-[#d2e3fc] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]"
                          >
                            <Layers size={11} />
                            <span>{item.duplicate_count} 源</span>
                          </button>
                        )}
                      </div>

                      {expandedSources.has(item.id) && item.related_sources.length > 0 && (
                        <ul
                          className="mt-2.5 space-y-1.5 rounded-xl bg-[#f5f7fa] p-3 text-[12px] text-[#4a4f59] dark:bg-[#1b1f2b] dark:text-[#b5bcc9]"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {item.related_sources.map((source) => (
                            <li key={source.item_id} className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-[#181a1f] dark:text-[#eceff4]">{source.source_name}</span>
                              <span className="text-[#80868b] dark:text-[#7f889c]">{source.source_category}</span>
                              <span className="text-[#80868b] dark:text-[#7f889c]">{relativeTime(source.published_at ?? source.fetched_at)}</span>
                              {/^https?:\/\//i.test(source.url) && (
                                <a
                                  href={source.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="ml-auto text-[#0b57d0] hover:underline dark:text-[#8ab4f8]"
                                >
                                  原文 ↗
                                </a>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Hover-Only Minimal Quick Actions */}
                    <div
                      className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                        item.is_starred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-label={item.is_starred ? '取消收藏' : '收藏'}
                        aria-pressed={item.is_starred}
                        onClick={() => handleUpdateItem(item, { is_starred: !item.is_starred })}
                        className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[#e7ebf1] ${
                          item.is_starred ? 'text-[#f59e0b]' : 'text-[#80868b]'
                        }`}
                      >
                        <Star size={14} fill={item.is_starred ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        title={item.is_read ? '标为未读' : '标为已读'}
                        aria-label={item.is_read ? '标为未读' : '标为已读'}
                        aria-pressed={item.is_read}
                        onClick={() => handleUpdateItem(item, { is_read: !item.is_read })}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-[#80868b] opacity-0 transition-all hover:bg-[#e7ebf1] hover:text-[#181a1f] group-hover:opacity-100"
                      >
                        <Check size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        title="不感兴趣 (X)"
                        aria-label="不感兴趣"
                        onClick={() => void handleUpdateItem(item, { is_dismissed: true })}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-[#80868b] opacity-0 transition-all hover:bg-[#e7ebf1] hover:text-[#181a1f] group-hover:opacity-100"
                      >
                        <EyeOff size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>

      {/* Pagination Bar */}
      {!error && total > PAGE_SIZE && (
        <div className="flex shrink-0 items-center justify-between border-t border-[#eff1f5] px-5 py-2.5 text-[12px] text-[#6c737f] dark:border-[#242938] dark:text-[#8f99ad]">
          <button
            type="button"
            disabled={page === 0 || loading}
            onClick={() => setPage((p) => p - 1)}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1 hover:bg-[#f1f3f6] disabled:opacity-40 dark:hover:bg-[#242938]"
          >
            <ChevronLeft size={14} />
            上一页
          </button>
          <span className="tabular-nums">
            第 {page + 1} / {Math.ceil(total / PAGE_SIZE)} 页
          </span>
          <button
            type="button"
            disabled={(page + 1) * PAGE_SIZE >= total || loading}
            onClick={() => setPage((p) => p + 1)}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1 hover:bg-[#f1f3f6] disabled:opacity-40 dark:hover:bg-[#242938]"
          >
            下一页
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </section>
  )
}
