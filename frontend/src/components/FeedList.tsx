import { useState, type Dispatch, type SetStateAction } from 'react'
import { EyeOff, Check, ChevronLeft, ChevronRight, Inbox, LoaderCircle, Radio, RefreshCw, Sparkles, Star, X } from 'lucide-react'
import { api, relativeTime, type DigestToday, type Item, type ItemSortBy, type Source, type Topic } from '../api/client'
import { PAGE_SIZE, scoreBadgeStyle } from './shared'

type Props = {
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
  topic, onClearTopic,
  dedup, onDedupChange, dedupDisabled,
  sortBy, onSortChange, minScore, onScoreChange, timeRange, onTimeChange, todayView, tag: activeTag, onTagClick, onResetFilters,
  sources,
  digest,
  category,
  pending,
  refresh,
  runAction,
  setPage,
  setCategory,
  setSourceId,
  enabledCount,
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
  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[22px] bg-white ring-1 ring-[#e3e7ed]/80">
      {topic && <div className="border-b border-[#edf1f7] px-5 py-3"><span className="inline-flex items-center gap-2 rounded-full bg-[#d3e3fd] px-3 py-1 text-sm">{topic.name}<button aria-label="清除专题筛选" onClick={onClearTopic}><X size={12} /></button></span>{topic.question && <p title={topic.question} className="mt-2 line-clamp-2 text-xs text-[#5f6368]">{topic.question}</p>}</div>}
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
          <div className="inline-flex rounded-full bg-[#f0f4f9] p-0.5" role="group" aria-label="排序方式">
            {([['relevance', '按相关性'], ['latest', '按最新']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={sortBy === value} onClick={() => onSortChange(value)} className={`whitespace-nowrap rounded-full px-3 py-1 text-[12px] ${sortBy === value ? 'bg-[#d3e3fd] text-[#041e49]' : 'text-[#444746] hover:bg-[#e3e7ed]'}`}>{label}</button>)}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#edf1f7] px-5 py-2" aria-label="快捷筛选">
        <button type="button" aria-pressed={dedup} disabled={dedupDisabled} onClick={onDedupChange}
          title={dedupDisabled ? '单源和收藏视图保留独立条目' : '合并展示相同链接的条目'}
          className={`rounded-full px-2.5 py-1 text-[12px] disabled:opacity-50 ${dedup ? 'bg-[#d3e3fd] text-[#041e49]' : 'bg-[#f0f4f9] text-[#444746]'}`}>
          同链接折叠{dedupDisabled ? '（当前视图不适用）' : ''}
        </button>
        <div className="inline-flex flex-wrap gap-1" role="group" aria-label="评分阈值">
          {([[0, '全部评分'], [7, '≥ 7 分'], [8, '≥ 8 分']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={minScore === value} onClick={() => onScoreChange(value)} className={`rounded-full px-2.5 py-1 text-[12px] ${minScore === value ? 'bg-[#d3e3fd] text-[#041e49]' : 'bg-[#f0f4f9] text-[#444746] hover:bg-[#e3e7ed]'}`}>{label}</button>)}
        </div>
        <div className="inline-flex flex-wrap gap-1" role="group" aria-label="时间范围">
          {([['all', '全部时间'], ['today', '今日'], ['week', '近 7 天']] as const).map(([value, label]) => <button key={value} type="button" disabled={todayView} aria-pressed={(todayView ? 'today' : timeRange) === value} onClick={() => onTimeChange(value)} className={`rounded-full px-2.5 py-1 text-[12px] disabled:cursor-default ${(todayView ? 'today' : timeRange) === value ? 'bg-[#d3e3fd] text-[#041e49]' : 'bg-[#f0f4f9] text-[#444746] hover:bg-[#e3e7ed] disabled:opacity-50'}`}>{label}</button>)}
        </div>
        {todayView && <span className="text-[11px] text-[#5f6368]">今日精选固定为今日</span>}
        {activeTag && <button type="button" onClick={() => onTagClick(activeTag)} aria-label={`清除标签 ${activeTag}`} className="rounded-full bg-[#d3e3fd] px-2.5 py-1 text-[12px] text-[#041e49]">#{activeTag} ×</button>}
        {(minScore !== 0 || timeRange !== 'all' || activeTag) && <button type="button" onClick={onResetFilters} className="rounded-full px-2.5 py-1 text-[12px] text-[#0b57d0] hover:bg-[#f0f4f9]">重置筛选</button>}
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
                      item.effective_score,
                    )}`}
                  >
                    <span title={item.score_reasons.join('\n') || `基础分 ${item.score}`}>{item.effective_score}{item.effective_score !== item.score && <small className="ml-0.5 text-[9px]">{item.effective_score > item.score ? '+' : ''}{item.effective_score - item.score}</small>}</span>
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
                        <button type="button" onClick={(event) => { event.stopPropagation(); onTagClick(tag) }} aria-pressed={tag.trim().toLowerCase() === activeTag?.trim().toLowerCase()}
                          key={`${tag}-${idx}`}
                          className={`rounded-md px-1.5 py-0.5 text-[10.5px] ${tag.trim().toLowerCase() === activeTag?.trim().toLowerCase() ? 'bg-[#d3e3fd] text-[#041e49]' : 'bg-[#f0f4f9] text-[#444746]'}`}
                        >
                          #{tag}
                        </button>
                      ))}
                      {item.duplicate_count > 1 && <button type="button" aria-expanded={expandedSources.has(item.id)}
                        onClick={event => { event.stopPropagation(); setExpandedSources(previous => {
                          const next = new Set(previous); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next
                        }) }} className="rounded-full bg-[#d3e3fd] px-2.5 py-1 font-medium text-[#041e49]">
                        同链接 · {item.duplicate_count} 源
                      </button>}
                    </div>
                    {expandedSources.has(item.id) && item.related_sources.length > 0 && <ul className="mt-2 space-y-2 rounded-2xl bg-[#f0f4f9] p-3 text-[12px] text-[#444746]" onClick={event => event.stopPropagation()}>
                      {item.related_sources.map(source => <li key={source.item_id} className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{source.source_name}</span><span>{source.source_category}</span>
                        <span>{relativeTime(source.published_at ?? source.fetched_at)}</span>
                        {/^https?:\/\//i.test(source.url) && <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-[#0b57d0] hover:underline">原文 ↗</a>}
                      </li>)}
                    </ul>}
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
                    <button type="button" disabled={isBusy} title="不感兴趣 (X)" aria-label="不感兴趣" onClick={() => void handleUpdateItem(item, { is_dismissed: true })} className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#e3e7ed]"><EyeOff size={15} /></button>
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
  )
}
