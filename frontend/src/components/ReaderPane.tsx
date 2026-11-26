import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  CheckCheck,
  Copy,
  EyeOff,
  LoaderCircle,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react'
import {
  api,
  relativeTime,
  type CopilotScope,
  type DigestToday,
  type FeedbackRuleCreate,
  type FeedbackScope,
  type Item,
  type Source,
} from '../api/client'
import { scoreBadgeStyle, SourceTypeIcon, sourceTypeLabel } from './shared'
import CopilotPanel from './CopilotPanel'
import MarkdownView from './MarkdownView'

type Props = {
  topicId: number | undefined
  onFeedback: (body: FeedbackRuleCreate) => Promise<void>
  tag: string | undefined
  onTagClick: (tag: string) => void
  onMuteTag: (tag: string) => Promise<void>
  sources: Source[]
  digest: DigestToday | null
  category: string | undefined
  sourceId: number | undefined
  pending: Set<string>
  runAction: (key: string, work: () => Promise<void>) => Promise<void>
  enabledCount: number
  selectedItem: Item | null
  handleUpdateItem: (item: Item, flags: { is_read?: boolean; is_starred?: boolean; is_dismissed?: boolean }) => Promise<void>
  handleSelectItem: (item: Item) => void
  items: Item[]
  expandedItemId: number | null
  paneMode: 'reader' | 'copilot'
  setPaneMode: Dispatch<SetStateAction<'reader' | 'copilot'>>
  openCopilot: (scope?: CopilotScope) => void
  handleExtractItem: (item: Item, force?: boolean) => Promise<void>
  copilotScope: CopilotScope
  setCopilotScope: Dispatch<SetStateAction<CopilotScope>>
  copilotFocus: number
  handleCopyUrl: (url: string) => Promise<void>
  setExpandedItemId: Dispatch<SetStateAction<number | null>>
  onItemUpdated: (item: Item) => void
  onContextLoaded: (itemId: number) => void
}

export default function ReaderPane({
  topicId,
  onFeedback,
  tag: activeTag,
  onTagClick,
  onMuteTag,
  sources,
  digest,
  category,
  sourceId,
  pending,
  runAction,
  enabledCount,
  selectedItem,
  handleUpdateItem,
  handleSelectItem,
  items,
  expandedItemId,
  paneMode,
  setPaneMode,
  openCopilot,
  handleExtractItem,
  copilotScope,
  setCopilotScope,
  copilotFocus,
  handleCopyUrl,
  setExpandedItemId,
  onItemUpdated,
  onContextLoaded,
}: Props) {
  const [feedbackTarget, setFeedbackTarget] = useState('source')
  const [feedbackScope, setFeedbackScope] = useState<FeedbackScope>(topicId ? 'topic' : 'global')
  const [feedbackReason, setFeedbackReason] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [reasonsOpen, setReasonsOpen] = useState(false)
  const feedbackRef = useRef<HTMLDivElement>(null)
  const referenceVersion = useRef(0)

  useEffect(() => {
    setFeedbackScope(topicId ? 'topic' : 'global')
  }, [topicId])

  useEffect(() => {
    setFeedbackTarget('source')
    setFeedbackReason('')
    setFeedbackOpen(false)
    setReasonsOpen(false)
  }, [selectedItem?.id])

  useEffect(() => {
    referenceVersion.current++
  }, [selectedItem?.id, category, sourceId])

  useEffect(() => {
    if (!feedbackOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (feedbackRef.current && !feedbackRef.current.contains(event.target as Node)) {
        setFeedbackOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    return () => window.removeEventListener('mousedown', onPointerDown)
  }, [feedbackOpen])

  const isExpanded = expandedItemId === selectedItem?.id && paneMode === 'reader'

  return (
    <aside
      className={`hidden min-w-[380px] flex-col overflow-hidden rounded-[20px] bg-white ring-1 ring-[#e6e8ee] transition-[width] duration-200 lg:flex ${
        isExpanded ? 'w-[66%] max-w-[920px]' : 'w-[44%] max-w-[580px]'
      }`}
    >
      {/* Unified Top Mode & Action Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#eff1f5] px-4 py-2.5">
        <div className="inline-flex rounded-full bg-[#f1f3f6] p-0.5" role="group" aria-label="阅读面板模式">
          {(['reader', 'copilot'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={paneMode === mode}
              onClick={() => (mode === 'copilot' ? openCopilot() : setPaneMode('reader'))}
              className={`rounded-full px-3.5 py-1 text-[12.5px] font-medium transition-colors ${
                paneMode === mode
                  ? 'bg-white text-[#181a1f] shadow-2xs'
                  : 'text-[#6c737f] hover:text-[#181a1f]'
              }`}
            >
              {mode === 'reader' ? '精读' : 'AI Copilot'}
            </button>
          ))}
        </div>

        {paneMode === 'reader' && selectedItem && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={pending.has(`item-${selectedItem.id}`)}
              title={selectedItem.is_starred ? '取消收藏 (S)' : '收藏 (S)'}
              aria-label={selectedItem.is_starred ? '取消收藏' : '收藏'}
              onClick={() => handleUpdateItem(selectedItem, { is_starred: !selectedItem.is_starred })}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                selectedItem.is_starred
                  ? 'bg-[#fef7e0] text-[#d97706]'
                  : 'text-[#5c6370] hover:bg-[#f1f3f6]'
              }`}
            >
              <Star size={15} fill={selectedItem.is_starred ? 'currentColor' : 'none'} />
            </button>

            <button
              type="button"
              disabled={pending.has(`item-${selectedItem.id}`)}
              title={selectedItem.is_read ? '标为未读' : '标为已读'}
              aria-label={selectedItem.is_read ? '标为未读' : '标为已读'}
              onClick={() => handleUpdateItem(selectedItem, { is_read: !selectedItem.is_read })}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6]"
            >
              <CheckCheck size={15} />
            </button>

            <button
              type="button"
              disabled={pending.has(`item-${selectedItem.id}`)}
              title="不感兴趣 (X)"
              aria-label="不感兴趣"
              onClick={() => void handleUpdateItem(selectedItem, { is_dismissed: true })}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6]"
            >
              <EyeOff size={15} />
            </button>

            {/* Preference Tuning Popover */}
            <div ref={feedbackRef} className="relative">
              <button
                type="button"
                title="调教推荐偏好"
                aria-label="调教推荐偏好"
                aria-expanded={feedbackOpen}
                onClick={() => setFeedbackOpen((open) => !open)}
                className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                  feedbackOpen ? 'bg-[#e8f0fe] text-[#0b57d0]' : 'text-[#5c6370] hover:bg-[#f1f3f6]'
                }`}
              >
                <SlidersHorizontal size={14} />
              </button>

              {feedbackOpen && (
                <div className="absolute right-0 z-30 mt-2 w-[290px] rounded-2xl border border-[#e6e8ee] bg-white p-4 shadow-[0_12px_32px_rgba(15,23,42,0.12)]">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#181a1f]">偏好反馈</span>
                    <button
                      type="button"
                      aria-label="关闭偏好反馈"
                      onClick={() => setFeedbackOpen(false)}
                      className="rounded-full p-1 text-[#6c737f] hover:bg-[#f1f3f6]"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  <div className="space-y-2.5 text-[12px]">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="反馈目标"
                        value={feedbackTarget}
                        onChange={(e) => setFeedbackTarget(e.target.value)}
                        className="min-w-0 rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-2.5 py-2 text-[#181a1f] outline-none focus:border-[#0b57d0]"
                      >
                        <option value="source">源：{selectedItem.source_name}</option>
                        {selectedItem.tags.map((tag) => (
                          <option key={tag} value={`tag:${tag}`}>
                            标签：#{tag}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="反馈作用域"
                        value={feedbackScope}
                        onChange={(e) => setFeedbackScope(e.target.value as FeedbackScope)}
                        className="rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-2.5 py-2 text-[#181a1f] outline-none focus:border-[#0b57d0]"
                      >
                        <option value="global">全局生效</option>
                        {topicId !== undefined && <option value="topic">当前专题</option>}
                        <option value="source">当前信源</option>
                      </select>
                    </div>
                    <input
                      aria-label="反馈原因"
                      placeholder="记录原因（选填，例如：干货多 / 营销文）"
                      maxLength={120}
                      value={feedbackReason}
                      onChange={(e) => setFeedbackReason(e.target.value)}
                      className="w-full rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-3 py-2 text-[#181a1f] outline-none focus:border-[#0b57d0]"
                    />
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={pending.has('feedback-create')}
                        onClick={() => {
                          void onFeedback({
                            scope: feedbackScope,
                            scope_id:
                              feedbackScope === 'topic'
                                ? topicId
                                : feedbackScope === 'source'
                                  ? selectedItem.source_id
                                  : null,
                            target_type: feedbackTarget === 'source' ? 'source' : 'tag',
                            target_value:
                              feedbackTarget === 'source' ? String(selectedItem.source_id) : feedbackTarget.slice(4),
                            sentiment: 'boost',
                            reason: feedbackReason,
                          })
                          setFeedbackOpen(false)
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#e6f4ea] px-3 py-2 font-medium text-[#137333] hover:bg-[#d4edda] disabled:opacity-50"
                      >
                        <ThumbsUp size={13} />
                        <span>多看此类 +2</span>
                      </button>
                      <button
                        type="button"
                        disabled={pending.has('feedback-create')}
                        onClick={() => {
                          void onFeedback({
                            scope: feedbackScope,
                            scope_id:
                              feedbackScope === 'topic'
                                ? topicId
                                : feedbackScope === 'source'
                                  ? selectedItem.source_id
                                  : null,
                            target_type: feedbackTarget === 'source' ? 'source' : 'tag',
                            target_value:
                              feedbackTarget === 'source' ? String(selectedItem.source_id) : feedbackTarget.slice(4),
                            sentiment: 'demote',
                            reason: feedbackReason,
                          })
                          setFeedbackOpen(false)
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#fce8e6] px-3 py-2 font-medium text-[#c5221f] hover:bg-[#f9d6d2] disabled:opacity-50"
                      >
                        <ThumbsDown size={13} />
                        <span>少看此类 -2</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleCopyUrl(selectedItem.url)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6]"
              title="复制链接"
              aria-label="复制链接"
            >
              <Copy size={14} />
            </button>

            <button
              type="button"
              onClick={() => setExpandedItemId((id) => (id === selectedItem.id ? null : selectedItem.id))}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6]"
              title={isExpanded ? '退出宽屏' : '宽屏沉浸阅读 (F)'}
              aria-label={isExpanded ? '退出宽屏' : '宽屏沉浸阅读'}
            >
              {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>

            {/^https?:\/\//i.test(selectedItem.url) && (
              <a
                href={selectedItem.url}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-1 inline-flex h-8 items-center gap-1 rounded-full bg-[#e8f0fe] px-3 text-[12px] font-medium text-[#0b57d0] transition-colors hover:bg-[#d2e3fc]"
              >
                <span>原文</span>
                <ArrowUpRight size={13} />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Copilot Panel */}
      <div className={paneMode === 'copilot' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <CopilotPanel
          item={selectedItem}
          sources={sources}
          category={category}
          sourceId={sourceId}
          extracting={!!selectedItem && pending.has(`extract-${selectedItem.id}`)}
          onExtract={handleExtractItem}
          onContextLoaded={onContextLoaded}
          scope={copilotScope}
          setScope={setCopilotScope}
          focusToken={copilotFocus}
          visible={paneMode === 'copilot'}
          onReference={async (reference) => {
            const version = ++referenceVersion.current
            const item =
              selectedItem?.id === reference.id ? selectedItem : items.find((entry) => entry.id === reference.id)
            if (item) {
              handleSelectItem(item)
              setPaneMode('reader')
            } else {
              try {
                const detail = await api.getItem(reference.id)
                if (version !== referenceVersion.current) return
                handleSelectItem(detail)
                setPaneMode('reader')
              } catch {
                if (version === referenceVersion.current && /^https?:\/\//i.test(reference.url)) {
                  window.open(reference.url, '_blank', 'noopener,noreferrer')
                }
              }
            }
          }}
        />
      </div>

      {/* Editorial Reader Body */}
      {paneMode === 'reader' &&
        (selectedItem ? (
          <div className="pane-scroll flex-1 overflow-y-auto px-7 py-6">
            <div className={isExpanded ? 'mx-auto max-w-[680px]' : ''}>
              {/* Meta Row */}
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#6c737f]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#3c4043]">
                  <SourceTypeIcon type={selectedItem.source_type} size={13} />
                  {selectedItem.source_name}
                </span>
                <span className="text-[#d0d5dd]">·</span>
                <span>{sourceTypeLabel(selectedItem.source_type)}</span>
                <span className="text-[#d0d5dd]">·</span>
                <time dateTime={selectedItem.published_at ?? selectedItem.fetched_at}>
                  {relativeTime(selectedItem.published_at ?? selectedItem.fetched_at)}
                </time>
              </div>

              {/* Editorial Title */}
              <h2 className="mt-3 text-[22px] leading-[1.38] font-semibold tracking-[-0.02em] text-[#181a1f]">
                {selectedItem.title}
              </h2>

              {/* Compact Score & Tags Row */}
              <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReasonsOpen((open) => !open)}
                  aria-expanded={reasonsOpen}
                  title="点击查看排序依据"
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold transition-opacity hover:opacity-85 ${scoreBadgeStyle(
                    selectedItem.effective_score,
                  )}`}
                >
                  <Sparkles size={12} />
                  <span>相关性 {selectedItem.effective_score}/10</span>
                </button>

                {selectedItem.tags.map((tag, i) => (
                  <span
                    key={`${tag}-${i}`}
                    className="group/tag inline-flex items-center rounded-full bg-[#f1f3f6] transition-colors hover:bg-[#e7ebf1]"
                  >
                    <button
                      type="button"
                      aria-pressed={activeTag?.trim().toLowerCase() === tag.trim().toLowerCase()}
                      onClick={() => onTagClick(tag)}
                      className={`rounded-full px-2.5 py-1 text-[11.5px] ${
                        activeTag?.trim().toLowerCase() === tag.trim().toLowerCase()
                          ? 'bg-[#dce8fc] font-medium text-[#0842a0]'
                          : 'text-[#4a4f59]'
                      }`}
                    >
                      #{tag}
                    </button>
                    <button
                      type="button"
                      title={`屏蔽标签 #${tag}`}
                      aria-label={`屏蔽标签 ${tag}`}
                      onClick={() => void onMuteTag(tag)}
                      className="mr-1 hidden h-4 w-4 items-center justify-center rounded-full text-[#6c737f] hover:bg-[#d8dee6] hover:text-[#181a1f] group-hover/tag:inline-flex"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>

              {/* On-demand Score Explanation Drawer */}
              {reasonsOpen && (
                <div className="mt-3 rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-3.5 py-2.5 text-[12px] text-[#4a4f59]">
                  <div className="mb-1 font-medium text-[#181a1f]">排序依据</div>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {(selectedItem.score_reasons.length
                      ? selectedItem.score_reasons
                      : [`基础分 ${selectedItem.score}`]
                    ).map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* AI Summary & Quick Actions Card */}
              <div className="mt-5 rounded-2xl border border-[#e6eaf2] bg-[#f7f9fc] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0b57d0]">
                    <Sparkles size={14} />
                    <span>核心摘要</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pending.has(`analysis-${selectedItem.id}`)}
                      onClick={() =>
                        void runAction(`analysis-${selectedItem.id}`, async () => {
                          const updated = await api.analyzeItem(selectedItem.id, !!selectedItem.deep_analysis)
                          onItemUpdated(updated)
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11.5px] font-medium text-[#0b57d0] ring-1 ring-[#dce3ef] transition-colors hover:bg-[#e8f0fe] disabled:opacity-50"
                    >
                      {pending.has(`analysis-${selectedItem.id}`) && <LoaderCircle size={12} className="spin" />}
                      <span>
                        {pending.has(`analysis-${selectedItem.id}`)
                          ? '解读中…'
                          : selectedItem.deep_analysis
                            ? '重新解读'
                            : 'AI 深度解读'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openCopilot('item')}
                      className="rounded-full bg-white px-3 py-1 text-[11.5px] font-medium text-[#4a4f59] ring-1 ring-[#e6e8ee] transition-colors hover:bg-[#f1f3f6]"
                    >
                      追问这篇
                    </button>
                  </div>
                </div>

                <div className="mt-3">
                  {selectedItem.summary.trim() ? (
                    <MarkdownView content={selectedItem.summary} compact />
                  ) : (
                    <p className="text-[13.5px] leading-relaxed text-[#6c737f]">
                      该条目暂无摘要，可点击下方「抓取全文」或右上角「原文」阅读完整内容。
                    </p>
                  )}
                </div>

                {selectedItem.deep_analysis && (
                  <div className="mt-4 border-t border-[#e3e8f2] pt-4">
                    <div className="mb-2 text-[11.5px] font-semibold tracking-wide text-[#0b57d0]">
                      AI 深度精读
                    </div>
                    <MarkdownView content={selectedItem.deep_analysis} compact />
                  </div>
                )}
              </div>

              {/* Full Article Reader Section */}
              <section className="mt-6" aria-label="正文全文">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eff1f5] pb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#181a1f]">
                      <BookOpen size={15} className="text-[#0b57d0]" />
                      <span>原文正文</span>
                    </h3>
                    {selectedItem.full_content.trim() && (
                      <span className="text-[11.5px] text-[#6c737f]">
                        约 {Math.max(1, Math.ceil(selectedItem.full_content.replace(/\s/g, '').length / 400))} 分钟 ·{' '}
                        {selectedItem.full_content.replace(/\s/g, '').length} 字
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pending.has(`extract-${selectedItem.id}`)}
                      onClick={() => void handleExtractItem(selectedItem, !!selectedItem.full_content.trim())}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#0842a0] disabled:opacity-50"
                    >
                      {pending.has(`extract-${selectedItem.id}`) && <LoaderCircle size={13} className="spin" />}
                      <span>
                        {pending.has(`extract-${selectedItem.id}`)
                          ? '抓取中…'
                          : selectedItem.full_content.trim()
                            ? '重新抓取'
                            : '抓取全文'}
                      </span>
                    </button>
                  </div>
                </div>

                {selectedItem.full_content.trim() ? (
                  <div className="mt-4">
                    <MarkdownView content={selectedItem.full_content} />
                  </div>
                ) : (
                  <p className="mt-4 rounded-xl bg-[#f8f9fb] px-4 py-3.5 text-[13px] leading-relaxed text-[#6c737f]">
                    按需抓取网页正文并保留标题、列表与代码块排版。快捷键 <kbd className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] ring-1 ring-[#e6e8ee]">F</kbd> 快速抓取或切换宽屏沉浸阅读。
                  </p>
                )}
              </section>

              {/* Related Cross-Source Mentions */}
              {selectedItem.related_sources.length > 0 && (
                <section className="mt-7 rounded-2xl border border-[#eff1f5] bg-[#f8f9fb] p-4">
                  <h3 className="text-[12.5px] font-semibold text-[#181a1f]">
                    同时被其他 {selectedItem.related_sources.length} 个来源收录
                  </h3>
                  <ul className="mt-2.5 space-y-2 text-[12px] text-[#4a4f59]">
                    {selectedItem.related_sources.map((source) => (
                      <li key={source.item_id} className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[#181a1f]">{source.source_name}</span>
                        <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] text-[#6c737f] ring-1 ring-[#e6e8ee]">
                          {sourceTypeLabel(source.source_type)}
                        </span>
                        <span className="text-[#80868b]">{relativeTime(source.published_at ?? source.fetched_at)}</span>
                        {/^https?:\/\//i.test(source.url) && (
                          <a
                            href={source.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ml-auto text-[#0b57d0] hover:underline"
                          >
                            原文 ↗
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f1f3f6] text-[#0b57d0]">
              <BookOpen size={24} />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-[#181a1f]">选择一篇动态开始精读</h3>
            <p className="mt-1.5 max-w-[260px] text-[13px] leading-relaxed text-[#6c737f]">
              支持 <kbd className="rounded bg-[#f1f3f6] px-1.5 py-0.5 font-mono text-[11px]">J/K</kbd> 上下切换、
              <kbd className="rounded bg-[#f1f3f6] px-1.5 py-0.5 font-mono text-[11px]">F</kbd> 抓全文与宽屏阅读、
              <kbd className="rounded bg-[#f1f3f6] px-1.5 py-0.5 font-mono text-[11px]">C</kbd> 唤起 Copilot。
            </p>
            <div className="mt-5 flex items-center gap-4 text-[12px] text-[#6c737f]">
              <span>活跃源 {enabledCount} 个</span>
              <span>·</span>
              <span>{digest?.date ?? '今日'}</span>
            </div>
          </div>
        ))}
    </aside>
  )
}
