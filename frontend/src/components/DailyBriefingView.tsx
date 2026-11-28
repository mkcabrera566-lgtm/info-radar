import { useState } from 'react'
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Layers,
  LoaderCircle,
  MessageSquare,
  Package,
  RefreshCw,
  Sparkles,
  Star,
} from 'lucide-react'
import {
  api,
  relativeTime,
  type DigestBriefing,
  type DigestToday,
  type Item,
} from '../api/client'
import MarkdownView from './MarkdownView'
import { getErrorMessage, scoreBadgeStyle } from './shared'

type Props = {
  digest: DigestToday | null
  selectedItem: Item | null
  fetching: boolean
  pending: Set<string>
  enabledCount: number
  onSelectItem: (item: Item) => void
  onUpdateItem: (
    item: Item,
    flags: { is_read?: boolean; is_starred?: boolean; is_dismissed?: boolean },
  ) => Promise<void>
  onRunFetch: () => Promise<void>
  onOpenPacks: () => void
  onOpenCategory: (category: string) => void
  onOpenTag: (tag: string) => void
  onOpenAllFeed: () => void
  onOpenTodayFeed: () => void
  onAskCopilot: (item: Item) => void
  setToast: (message: string) => void
}

function formatChineseDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return dateStr
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const weekday = weekdays[new Date(year, month - 1, day).getDay()]
  return `${year} 年 ${month} 月 ${day} 日 · ${weekday}`
}

export default function DailyBriefingView({
  digest,
  selectedItem,
  fetching,
  pending,
  enabledCount,
  onSelectItem,
  onUpdateItem,
  onRunFetch,
  onOpenPacks,
  onOpenCategory,
  onOpenTag,
  onOpenAllFeed,
  onOpenTodayFeed,
  onAskCopilot,
  setToast,
}: Props) {
  const [briefing, setBriefing] = useState<DigestBriefing | null>(null)
  const [generating, setGenerating] = useState(false)
  const [briefingCollapsed, setBriefingCollapsed] = useState(false)

  async function handleGenerateBriefing() {
    if (generating) return
    setGenerating(true)
    try {
      const result = await api.digestBriefing()
      setBriefing(result)
      setBriefingCollapsed(false)
    } catch (e) {
      setToast(getErrorMessage(e))
    } finally {
      setGenerating(false)
    }
  }

  const isFallbackWindow = Boolean(digest && digest.top_items.length === 0 && digest.fallback_items.length > 0)
  const headlineItems = digest ? (digest.top_items.length > 0 ? digest.top_items.slice(0, 10) : digest.fallback_items) : []

  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[20px] bg-white ring-1 ring-[#e6e8ee] dark:bg-[#161922] dark:ring-[#272c3a]">
      {/* Sticky Editorial Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#eff1f5] px-6 py-3.5 dark:border-[#242938]">
        <div className="min-w-0">
          <div className="text-[11.5px] font-medium tracking-wide text-[#6c737f] dark:text-[#8f99ad]">
            {digest ? formatChineseDate(digest.date) : '今日情报晨报'}
          </div>
          <h1 className="truncate text-[17px] font-semibold tracking-[-0.015em] text-[#181a1f] dark:text-[#f3f6fc]">
            今日情报简报
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onOpenPacks}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[#f1f3f6] px-3.5 text-[12.5px] font-medium text-[#3c4043] transition-colors hover:bg-[#e6eaf0] dark:bg-[#1e222e] dark:text-[#d8dee9] dark:hover:bg-[#2a3040]"
          >
            <Package size={14} className="text-[#0b57d0] dark:text-[#8ab4f8]" />
            <span>精选源包</span>
          </button>
          <button
            type="button"
            disabled={generating || !digest}
            onClick={() => void handleGenerateBriefing()}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3.5 text-[12.5px] font-medium text-[#0b57d0] transition-colors hover:bg-[#d2e3fc] disabled:opacity-50 dark:bg-[#1d2d4a] dark:text-[#9ec5fe] dark:hover:bg-[#253a60]"
          >
            {generating ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
            <span>{generating ? '生成中…' : briefing ? '刷新 AI 综述' : 'AI 今日综述'}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Briefing Content */}
      <div className="pane-scroll flex-1 overflow-y-auto px-6 py-5">
        {!digest ? (
          <div role="status" className="flex h-full flex-col items-center justify-center gap-3 text-[#6c737f] dark:text-[#8f99ad]">
            <LoaderCircle size={22} className="spin text-[#0b57d0] dark:text-[#8ab4f8]" />
            <span className="text-[13px]">正在汇总今日情报态势…</span>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Editorial Lead & KPI Strip */}
            <div className="rounded-2xl bg-[#f8fafe] p-5 ring-1 ring-[#e6edf8] dark:bg-[#1a1f2c] dark:ring-[#262d3f]">
              <p className="text-[14px] leading-[1.7] text-[#2c313a] dark:text-[#d8dee9]">
                {digest.briefing_headline}
              </p>
              <div className="mt-4 grid grid-cols-3 gap-3">
                <div className="rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-[#eaedf3] dark:bg-[#141720] dark:ring-[#242a3a]">
                  <div className="text-[11px] font-medium text-[#6c737f] dark:text-[#8f99ad]">高分精选（≥7）</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="text-[20px] font-semibold tabular-nums text-[#137333] dark:text-[#6dd58c]">
                      {digest.high_score_count}
                    </span>
                    {digest.unread_high_score_count > 0 && (
                      <span className="text-[11px] font-medium text-[#0b57d0] dark:text-[#8ab4f8]">
                        {digest.unread_high_score_count} 未读
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-[#eaedf3] dark:bg-[#141720] dark:ring-[#242a3a]">
                  <div className="text-[11px] font-medium text-[#6c737f] dark:text-[#8f99ad]">今日去重信号</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="text-[20px] font-semibold tabular-nums text-[#181a1f] dark:text-[#f3f6fc]">
                      {digest.total_today}
                    </span>
                    <span className="text-[11px] text-[#80868b] dark:text-[#7f889c]">条</span>
                  </div>
                </div>
                <div className="rounded-xl bg-white px-3.5 py-2.5 ring-1 ring-[#eaedf3] dark:bg-[#141720] dark:ring-[#242a3a]">
                  <div className="text-[11px] font-medium text-[#6c737f] dark:text-[#8f99ad]">启用信息源</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="text-[20px] font-semibold tabular-nums text-[#181a1f] dark:text-[#f3f6fc]">
                      {enabledCount}
                    </span>
                    <span className="text-[11px] text-[#80868b] dark:text-[#7f889c]">
                      覆盖 {digest.category_breakdown.length} 领域
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* On-demand AI Briefing Synthesis Card */}
            {briefing && (
              <div className="rounded-2xl border border-[#d6e4ff] bg-[#fcfdff] p-5 dark:border-[#2a3b5c] dark:bg-[#171d2a]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles size={15} className="text-[#0b57d0] dark:text-[#8ab4f8]" />
                    <h2 className="text-[14px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">今日晨报综述</h2>
                    <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10.5px] font-medium text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">
                      {briefing.mode === 'llm' ? 'AI 提炼' : '本地规则汇总'} · {briefing.item_count} 条信号
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBriefingCollapsed((c) => !c)}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] text-[#6c737f] hover:bg-[#f1f3f6] dark:text-[#8f99ad] dark:hover:bg-[#242938]"
                  >
                    <span>{briefingCollapsed ? '展开' : '收起'}</span>
                    {briefingCollapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                  </button>
                </div>
                {!briefingCollapsed && (
                  <div className="mt-3 border-t border-[#e8effc] pt-3 dark:border-[#253048]">
                    <MarkdownView content={briefing.content} />
                  </div>
                )}
              </div>
            )}

            {/* Category Breakdown & Hot Tags */}
            {(digest.category_breakdown.length > 0 || digest.hot_tags.length > 0) && (
              <div className="grid gap-4 sm:grid-cols-2">
                {digest.category_breakdown.length > 0 && (
                  <div className="rounded-2xl border border-[#eff1f5] p-4 dark:border-[#242938]">
                    <div className="mb-2.5 text-[12px] font-semibold text-[#5f6368] dark:text-[#8f99ad]">领域脉搏</div>
                    <div className="flex flex-wrap gap-1.5">
                      {digest.category_breakdown.map((stat) => (
                        <button
                          key={stat.category}
                          type="button"
                          onClick={() => onOpenCategory(stat.category)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#f5f7fa] px-3 py-1 text-[12px] text-[#24272c] transition-colors hover:bg-[#e8f0fe] hover:text-[#0b57d0] dark:bg-[#1e222e] dark:text-[#d8dee9] dark:hover:bg-[#1d2d4a] dark:hover:text-[#9ec5fe]"
                        >
                          <span className="font-medium">{stat.category}</span>
                          <span className="tabular-nums text-[11px] text-[#6c737f] dark:text-[#8f99ad]">
                            {stat.high_score > 0 ? `${stat.high_score} 精选 / ${stat.total}` : stat.total}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {digest.hot_tags.length > 0 && (
                  <div className="rounded-2xl border border-[#eff1f5] p-4 dark:border-[#242938]">
                    <div className="mb-2.5 text-[12px] font-semibold text-[#5f6368] dark:text-[#8f99ad]">热门主题</div>
                    <div className="flex flex-wrap gap-1.5">
                      {digest.hot_tags.map((stat) => (
                        <button
                          key={stat.tag}
                          type="button"
                          onClick={() => onOpenTag(stat.tag)}
                          className="inline-flex items-center gap-1 rounded-full bg-[#f1f3f6] px-2.5 py-1 text-[12px] text-[#4a4f59] transition-colors hover:bg-[#dce8fc] hover:text-[#0842a0] dark:bg-[#1e222e] dark:text-[#b5bcc9] dark:hover:bg-[#1d2d4a] dark:hover:text-[#9ec5fe]"
                        >
                          <span>#{stat.tag}</span>
                          <span className="tabular-nums text-[10.5px] opacity-75">{stat.count}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Top Signals or Empty Onboarding */}
            {headlineItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#d8dde6] bg-[#fafbfd] px-6 py-10 text-center dark:border-[#32394c] dark:bg-[#191d28]">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">
                  <Package size={22} />
                </div>
                <h2 className="mt-3 text-[15.5px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">
                  一键配置你的高质量情报源
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-[#5c6370] dark:text-[#9aa4b8]">
                  从 AI 前沿、系统架构、中文深度、前端生态与云原生安全 5 大精选源包中一键订阅，随后抓取即可生成每日高信噪比情报简报。
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={onOpenPacks}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0b57d0] px-5 py-2 text-[13px] font-medium text-white shadow-xs hover:bg-[#0842a0] dark:bg-[#2563eb] dark:hover:bg-[#1d4ed8]"
                  >
                    <Package size={15} />
                    <span>浏览精选订阅源包</span>
                  </button>
                  <button
                    type="button"
                    disabled={fetching}
                    onClick={() => void onRunFetch()}
                    className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[13px] font-medium text-[#3c4043] ring-1 ring-[#dadce0] hover:bg-[#f1f3f6] disabled:opacity-60 dark:bg-[#222736] dark:text-[#d8dee9] dark:ring-[#323a50] dark:hover:bg-[#2a3042]"
                  >
                    <RefreshCw size={14} className={fetching ? 'spin' : ''} />
                    <span>{fetching ? '正在抓取…' : '立即抓取信号'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[14.5px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">
                      {isFallbackWindow ? '近 7 天高价值动态（补看）' : '今日重点信号'}
                    </h2>
                    <span className="rounded-full bg-[#f1f3f6] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#6c737f] dark:bg-[#222736] dark:text-[#9aa4b8]">
                      {headlineItems.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[12px]">
                    {!isFallbackWindow && (
                      <button
                        type="button"
                        onClick={onOpenTodayFeed}
                        className="inline-flex items-center gap-1 font-medium text-[#0b57d0] hover:underline dark:text-[#8ab4f8]"
                      >
                        <span>今日精选全部</span>
                        <ArrowRight size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenAllFeed}
                      className="inline-flex items-center gap-1 font-medium text-[#5f6368] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]"
                    >
                      <span>全部动态流</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>

                {isFallbackWindow && (
                  <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-[#fef7e0] px-4 py-2.5 text-[12.5px] text-[#8a5300] dark:bg-[#2f2510] dark:text-[#fbbf24]">
                    <span>今日尚未捕获 ≥7 分新信号，点击「立即抓取」获取最新情报。</span>
                    <button
                      type="button"
                      disabled={fetching}
                      onClick={() => void onRunFetch()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#8a5300] shadow-2xs hover:bg-[#fffaf0] disabled:opacity-60 dark:bg-[#423314] dark:text-[#fde68a] dark:hover:bg-[#52401a]"
                    >
                      <RefreshCw size={12} className={fetching ? 'spin' : ''} />
                      <span>立即抓取</span>
                    </button>
                  </div>
                )}

                <div className="space-y-2.5">
                  {headlineItems.map((item, idx) => {
                    const isSelected = selectedItem?.id === item.id
                    const isBusy = pending.has(`item-${item.id}`)
                    return (
                      <article
                        key={item.id}
                        onClick={() => onSelectItem(item)}
                        className={`group relative cursor-pointer rounded-2xl border p-4 transition-all ${
                          isSelected
                            ? 'border-[#0b57d0]/40 bg-[#f0f5ff] dark:border-[#4c7ef3]/50 dark:bg-[#1a2438]'
                            : 'border-[#eff1f5] bg-white hover:border-[#d8dde6] hover:bg-[#fafbfd] dark:border-[#242938] dark:bg-[#161922] dark:hover:border-[#343c52] dark:hover:bg-[#1b1f2c]'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                            <span
                              className={`flex h-7 min-w-7 items-center justify-center rounded-lg px-1.5 text-[12.5px] font-semibold tabular-nums ${scoreBadgeStyle(
                                item.effective_score,
                              )}`}
                            >
                              {item.effective_score}
                            </span>
                            <span className="text-[10px] font-medium tabular-nums text-[#9aa0a6] dark:text-[#6e778b]">
                              #{idx + 1}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-start gap-2">
                              {!item.is_read && (
                                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0b57d0] dark:bg-[#6ea8fe]" />
                              )}
                              <h3
                                className={`line-clamp-2 text-[14.5px] leading-[1.45] ${
                                  item.is_read
                                    ? 'font-normal text-[#6c737f] dark:text-[#848d9f]'
                                    : 'font-semibold text-[#181a1f] dark:text-[#f3f6fc]'
                                }`}
                              >
                                {item.title}
                              </h3>
                            </div>

                            {item.summary.trim() && (
                              <p className="mt-1.5 line-clamp-2 text-[13px] leading-[1.6] text-[#5c6370] dark:text-[#9aa4b8]">
                                {item.summary}
                              </p>
                            )}

                            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#6c737f] dark:text-[#848d9f]">
                              <span className="font-medium text-[#4a4f59] dark:text-[#b5bcc9]">{item.source_name}</span>
                              <span className="text-[#d0d5dd] dark:text-[#3b4254]">·</span>
                              <span>{item.source_category}</span>
                              <span className="text-[#d0d5dd] dark:text-[#3b4254]">·</span>
                              <time dateTime={item.published_at ?? item.fetched_at}>
                                {relativeTime(item.published_at ?? item.fetched_at)}
                              </time>
                              {item.tags.slice(0, 2).map((t, i) => (
                                <button
                                  key={`${t}-${i}`}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onOpenTag(t)
                                  }}
                                  className="rounded-md bg-[#f1f3f6] px-1.5 py-0.5 text-[11px] text-[#5c6370] hover:bg-[#dce8fc] hover:text-[#0842a0] dark:bg-[#222736] dark:text-[#9aa4b8] dark:hover:bg-[#1d2d4a] dark:hover:text-[#9ec5fe]"
                                >
                                  #{t}
                                </button>
                              ))}
                              {item.duplicate_count > 1 && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11px] font-medium text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">
                                  <Layers size={11} />
                                  {item.duplicate_count} 源
                                </span>
                              )}
                            </div>
                          </div>

                          <div
                            className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={isBusy}
                              title={item.is_starred ? '取消收藏' : '收藏'}
                              aria-label={item.is_starred ? '取消收藏' : '收藏'}
                              onClick={() => void onUpdateItem(item, { is_starred: !item.is_starred })}
                              className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[#e7ebf1] dark:hover:bg-[#2a3040] ${
                                item.is_starred ? 'text-[#f59e0b]' : 'text-[#80868b] dark:text-[#8f99ad]'
                              }`}
                            >
                              <Star size={14} fill={item.is_starred ? 'currentColor' : 'none'} />
                            </button>
                            <button
                              type="button"
                              title="向 AI Copilot 追问"
                              aria-label="向 AI Copilot 追问"
                              onClick={() => onAskCopilot(item)}
                              className="flex h-7 w-7 items-center justify-center rounded-full text-[#80868b] hover:bg-[#e7ebf1] hover:text-[#0b57d0] dark:text-[#8f99ad] dark:hover:bg-[#2a3040] dark:hover:text-[#9ec5fe]"
                            >
                              <MessageSquare size={14} />
                            </button>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
