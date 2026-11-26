import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { EyeOff, ArrowUpRight, BookOpen, CheckCheck, Copy, LoaderCircle, Sparkles, Star } from 'lucide-react'
import { api, relativeTime, type DigestToday, type CopilotScope, type Item, type Source, type FeedbackRuleCreate, type FeedbackScope } from '../api/client'
import { SourceTypeIcon, sourceTypeLabel, scoreBadgeStyle } from './shared'

import CopilotPanel from './CopilotPanel'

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
  topicId, onFeedback,
  tag: activeTag, onTagClick,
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
  useEffect(() => { setFeedbackScope(topicId ? 'topic' : 'global') }, [topicId])
  useEffect(() => { setFeedbackTarget('source'); setFeedbackReason('') }, [selectedItem?.id])
  const referenceVersion = useRef(0)
  useEffect(() => { referenceVersion.current++ }, [selectedItem?.id, category, sourceId])
  return (
    <aside className={`hidden min-w-[360px] flex-col overflow-hidden rounded-[22px] bg-white ring-1 ring-[#e3e7ed]/80 lg:flex ${expandedItemId === selectedItem?.id && paneMode === 'reader' ? 'w-[68%] max-w-[960px]' : 'w-[42%] max-w-[540px]'}`}>
      <div className="flex shrink-0 gap-1 border-b border-[#edf1f7] p-3" aria-label="阅读面板模式">
        {(['reader', 'copilot'] as const).map((mode) => (
          <button key={mode} type="button" aria-pressed={paneMode === mode}
            onClick={() => mode === 'copilot' ? openCopilot() : setPaneMode('reader')}
            className={`flex-1 rounded-full px-4 py-2 text-[13px] font-medium ${paneMode === mode ? 'bg-[#d3e3fd] text-[#041e49]' : 'bg-[#f0f4f9] text-[#444746] hover:bg-[#d3e3fd]'}`}>
            {mode === 'reader' ? '精读视图' : 'AI Copilot'}
          </button>
        ))}
      </div>
      <div className={paneMode === 'copilot' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <CopilotPanel item={selectedItem} sources={sources} category={category} sourceId={sourceId}
          extracting={!!selectedItem && pending.has(`extract-${selectedItem.id}`)} onExtract={handleExtractItem}
          onContextLoaded={onContextLoaded}
          scope={copilotScope} setScope={setCopilotScope} focusToken={copilotFocus}
          visible={paneMode === 'copilot'} onReference={async (reference) => {
            const version = ++referenceVersion.current
            const item = selectedItem?.id === reference.id ? selectedItem : items.find((entry) => entry.id === reference.id)
            if (item) { handleSelectItem(item); setPaneMode('reader') }
            else {
              try {
                const detail = await api.getItem(reference.id)
                if (version !== referenceVersion.current) return
                handleSelectItem(detail); setPaneMode('reader')
              } catch {
                if (version === referenceVersion.current && /^https?:\/\//i.test(reference.url)) {
                  window.open(reference.url, '_blank', 'noopener,noreferrer')
                }
              }
            }
          }} />
      </div>
      {paneMode === 'reader' && (selectedItem ? (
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

              <button type="button" disabled={pending.has(`item-${selectedItem.id}`)} title="不感兴趣 (X)" onClick={() => void handleUpdateItem(selectedItem, { is_dismissed: true })} className="rounded-full p-2 text-[#444746] hover:bg-[#f0f4f9]"><EyeOff size={15} /><span className="sr-only">不感兴趣</span></button>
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
            <details className="my-3 rounded-2xl bg-[#f0f4f9] p-3 text-sm">
              <summary className="cursor-pointer font-medium">排序依据 · {selectedItem.effective_score} / 10</summary>
              <ul className="mt-2 space-y-1 text-xs text-[#5f6368]">{(selectedItem.score_reasons.length ? selectedItem.score_reasons : [`基础分 ${selectedItem.score}`]).map((reason, index) => <li key={index}>{reason}</li>)}</ul>
            </details>
            <fieldset className="my-3 space-y-2 rounded-2xl border border-[#e3e7ed] p-3 text-xs">
              <legend className="px-1 font-medium">偏好反馈</legend>
              <div className="flex flex-wrap gap-2">
                <select aria-label="反馈目标" value={feedbackTarget} onChange={e => setFeedbackTarget(e.target.value)} className="min-w-0 max-w-full rounded-lg bg-[#f0f4f9] p-2"><option value="source">信息源：{selectedItem.source_name}</option>{selectedItem.tags.map(tag => <option key={tag} value={`tag:${tag}`}>标签：{tag}</option>)}</select>
                <select aria-label="反馈作用域" value={feedbackScope} onChange={e => setFeedbackScope(e.target.value as FeedbackScope)} className="rounded-lg bg-[#f0f4f9] p-2"><option value="global">全局</option>{topicId !== undefined && <option value="topic">当前专题</option>}<option value="source">当前信息源</option></select>
              </div>
              <input aria-label="反馈原因" placeholder="原因（选填）" maxLength={120} value={feedbackReason} onChange={e => setFeedbackReason(e.target.value)} className="w-full rounded-lg bg-[#f0f4f9] p-2" />
              <div className="flex flex-wrap gap-2">{(['boost', 'demote'] as const).map(sentiment => <button key={sentiment} disabled={pending.has('feedback-create')} className="rounded-full bg-[#d3e3fd] px-3 py-2 disabled:opacity-50" onClick={() => void onFeedback({ scope: feedbackScope, scope_id: feedbackScope === 'topic' ? topicId : feedbackScope === 'source' ? selectedItem.source_id : null, target_type: feedbackTarget === 'source' ? 'source' : 'tag', target_value: feedbackTarget === 'source' ? String(selectedItem.source_id) : feedbackTarget.slice(4), sentiment, reason: feedbackReason })}>{sentiment === 'boost' ? '多看此类 (+2)' : '少看此类 (-2)'}</button>)}</div>
            </fieldset>


            {/* Score & Tags Row */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ${scoreBadgeStyle(
                  selectedItem.effective_score,
                )}`}
              >
                <Sparkles size={13} />
                相关性 {selectedItem.effective_score} / 10
              </span>
              {selectedItem.tags.map((tag, i) => (
                <span key={`${tag}-${i}`} className="inline-flex items-center rounded-full bg-[#f0f4f9]">
                  <button type="button" aria-pressed={activeTag?.trim().toLowerCase() === tag.trim().toLowerCase()} onClick={() => onTagClick(tag)} className={`rounded-full px-3 py-1 text-[12px] ${activeTag?.trim().toLowerCase() === tag.trim().toLowerCase() ? 'bg-[#d3e3fd] text-[#041e49]' : 'text-[#444746] hover:bg-[#e3e7ed]'}`}>#{tag}</button>
                  <button type="button" title={`屏蔽 #${tag}：将隐藏后续标题或标签命中的内容`} aria-label={`屏蔽标签 ${tag}`} onClick={() => void onMuteTag(tag)} className="rounded-full px-2 py-1 text-[12px] text-[#5f6368] hover:bg-[#e3e7ed]">屏蔽</button>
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
                      onItemUpdated(updated)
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
              <button type="button" onClick={() => openCopilot('item')}
                className="mt-3 rounded-full bg-white px-4 py-2 text-[12px] font-medium text-[#0b57d0] hover:bg-[#d3e3fd]">
                向 Copilot 追问这篇
              </button>
            </div>
            <section className="mt-5 rounded-[24px] bg-[#f0f4f9] p-5" aria-label="正文全文">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#1f1f1f]"><BookOpen size={17} />正文全文</h3>
                {selectedItem.full_content.trim() && <span className="rounded-full bg-[#d3e3fd] px-3 py-1 text-[12px] text-[#041e49]">约 {Math.max(1, Math.ceil(selectedItem.full_content.replace(/\s/g, '').length / 400))} 分钟 · {selectedItem.full_content.replace(/\s/g, '').length} 字</span>}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={pending.has(`extract-${selectedItem.id}`)}
                  onClick={() => void handleExtractItem(selectedItem, !!selectedItem.full_content.trim())}
                  className="inline-flex items-center gap-2 rounded-full bg-[#0b57d0] px-4 py-2 text-[12px] font-medium text-white hover:bg-[#0842a0] disabled:opacity-50">
                  {pending.has(`extract-${selectedItem.id}`) && <LoaderCircle size={14} className="spin" />}
                  {pending.has(`extract-${selectedItem.id}`) ? '抓取中…' : selectedItem.full_content.trim() ? '重新抓取' : '抓取全文'}
                </button>
                {selectedItem.full_content.trim() && <button type="button" aria-expanded={expandedItemId === selectedItem.id}
                  onClick={() => setExpandedItemId((id) => id === selectedItem.id ? null : selectedItem.id)}
                  className="rounded-full px-4 py-2 text-[12px] font-medium text-[#0b57d0] hover:bg-[#d3e3fd]">
                  {expandedItemId === selectedItem.id ? '收起全文' : '展开全文 · 沉浸阅读'}
                </button>}
              </div>
              {selectedItem.full_content.trim() ? <div className={`mt-4 whitespace-pre-line break-words text-[15px] leading-[1.85] text-[#1f1f1f] ${expandedItemId === selectedItem.id ? '' : 'max-h-72 overflow-y-auto'}`}>
                {selectedItem.full_content}
              </div> : <p className="mt-3 text-[13px] leading-relaxed text-[#444746]">按需载入网页正文，在这里精读，并为 AI 解读与伴读补全上下文。快捷键 F 抓取或展开全文。</p>}
            </section>
            {/* Link Preview Box */}
            {selectedItem.related_sources.length > 0 && <section className="mt-5 rounded-2xl bg-[#f0f4f9] p-4">
              <h3 className="text-[13px] font-semibold text-[#1f1f1f]">同时被以下来源收录（{selectedItem.related_sources.length}）</h3>
              <ul className="mt-3 space-y-2 text-[12px] text-[#444746]">
                {selectedItem.related_sources.map(source => <li key={source.item_id} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{source.source_name}</span>
                  <span className="rounded-full bg-[#d3e3fd] px-2 py-0.5">{sourceTypeLabel(source.source_type)}</span>
                  <span>{relativeTime(source.published_at ?? source.fetched_at)}</span>
                  {/^https?:\/\//i.test(source.url) && <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-[#0b57d0] hover:underline">原文 ↗</a>}
                </li>)}
              </ul>
            </section>}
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
      ))}
    </aside>
  )
}
