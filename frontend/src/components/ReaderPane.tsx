import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  Focus,
  LoaderCircle,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Type,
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
import {
  READER_FONT_FAMILY_VAL,
  READER_FONT_SIZE_PX,
  READER_LINE_HEIGHT_VAL,
  type ReaderPrefs,
} from '../hooks/usePreferences'
import { scoreBadgeStyle, SourceTypeIcon, sourceTypeLabel } from './shared'
import CopilotPanel from './CopilotPanel'
import MarkdownView from './MarkdownView'

type Props = {
  drawerOpen: boolean
  onCloseDrawer: () => void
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
  handleUpdateItem: (item: Item, flags: { is_read?: boolean; is_starred?: boolean; is_dismissed?: boolean; user_note?: string }) => Promise<void>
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
  readerPrefs: ReaderPrefs
  onReaderPrefsChange: Dispatch<SetStateAction<ReaderPrefs>>
  onResetReaderPrefs: () => void
  focusMode: boolean
  onToggleFocusMode: () => void
  hasPrev: boolean
  hasNext: boolean
  onNavigatePrev: () => void
  onNavigateNext: () => void
}

export default function ReaderPane({
  drawerOpen, onCloseDrawer,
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
  readerPrefs,
  onReaderPrefsChange,
  onResetReaderPrefs,
  focusMode,
  onToggleFocusMode,
  hasPrev,
  hasNext,
  onNavigatePrev,
  onNavigateNext,
}: Props) {
  const [feedbackTarget, setFeedbackTarget] = useState('source')
  const [feedbackScope, setFeedbackScope] = useState<FeedbackScope>(topicId ? 'topic' : 'global')
  const [feedbackReason, setFeedbackReason] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [typoOpen, setTypoOpen] = useState(false)
  const [reasonsOpen, setReasonsOpen] = useState(false)
  const feedbackRef = useRef<HTMLDivElement>(null)
  const typoRef = useRef<HTMLDivElement>(null)
  const referenceVersion = useRef(0)
  const backButton = useRef<HTMLButtonElement>(null)
  const drawer = useRef<HTMLElement>(null)

  useEffect(() => {
    if (drawerOpen && window.matchMedia('(max-width: 1023px)').matches) backButton.current?.focus()
  }, [drawerOpen])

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
    if (!feedbackOpen && !typoOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (feedbackOpen && feedbackRef.current && !feedbackRef.current.contains(event.target as Node)) {
        setFeedbackOpen(false)
      }
      if (typoOpen && typoRef.current && !typoRef.current.contains(event.target as Node)) {
        setTypoOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    return () => window.removeEventListener('mousedown', onPointerDown)
  }, [feedbackOpen, typoOpen])

  const isExpanded = expandedItemId === selectedItem?.id && paneMode === 'reader'

  const readerVars = {
    '--reader-font-size': READER_FONT_SIZE_PX[readerPrefs.fontSize],
    '--reader-line-height': READER_LINE_HEIGHT_VAL[readerPrefs.lineHeight],
    '--reader-font-family': READER_FONT_FAMILY_VAL[readerPrefs.fontFamily],
  } as CSSProperties

  return (
    <aside
      ref={drawer}
      style={readerVars}
      onKeyDown={event => {
        if (!drawerOpen || !window.matchMedia('(max-width: 1023px)').matches || event.key !== 'Tab') return
        const controls = Array.from(drawer.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, select, a[href], [tabindex="0"]') ?? [])
          .filter(element => element.offsetParent !== null)
        const first = controls[0], last = controls[controls.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }}
      className={
        drawerOpen
          ? 'fixed inset-0 z-50 flex min-w-0 flex-col overflow-hidden bg-white dark:bg-[#161922] lg:static lg:z-auto lg:min-w-[380px] lg:w-[44%] lg:max-w-[580px] lg:rounded-[20px] lg:ring-1 lg:ring-[#e6e8ee] lg:dark:ring-[#272c3a]'
          : focusMode
          ? 'mx-auto flex w-full max-w-[960px] flex-1 flex-col overflow-hidden rounded-[22px] bg-white ring-1 ring-[#e6e8ee] transition-all dark:bg-[#161922] dark:ring-[#272c3a]'
          : `hidden min-w-[380px] flex-col overflow-hidden rounded-[20px] bg-white ring-1 ring-[#e6e8ee] transition-[width] duration-200 dark:bg-[#161922] dark:ring-[#272c3a] lg:flex ${
              isExpanded ? 'w-[66%] max-w-[920px]' : 'w-[44%] max-w-[580px]'
            }`
      }
    >
      <div className="shrink-0 border-b border-[#eff1f5] p-2 dark:border-[#242938] lg:hidden">
        <button ref={backButton} type="button" onClick={onCloseDrawer} className="inline-flex items-center gap-2 rounded-full px-3 py-2 text-sm hover:bg-[#f1f3f6] dark:hover:bg-[#2b3142]"><ArrowLeft size={16} />返回列表</button>
      </div>
      {/* Unified Top Mode & Action Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#eff1f5] px-4 py-2.5 dark:border-[#242938]">
        <div className="flex items-center gap-2">
          {focusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              title="退出专注阅读 (Esc / Z)"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#f1f3f6] px-3 text-[12px] font-medium text-[#3c4043] transition-colors hover:bg-[#e6eaf0] dark:bg-[#1e222e] dark:text-[#d8dee9] dark:hover:bg-[#2a3040]"
            >
              <ArrowLeft size={14} />
              <span>退出专注</span>
            </button>
          )}

          <div className="inline-flex rounded-full bg-[#f1f3f6] p-0.5 dark:bg-[#1e222e]" role="group" aria-label="阅读面板模式">
            {(['reader', 'copilot'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={paneMode === mode}
                onClick={() => (mode === 'copilot' ? openCopilot() : setPaneMode('reader'))}
                className={`rounded-full px-3.5 py-1 text-[12.5px] font-medium transition-colors ${
                  paneMode === mode
                    ? 'bg-white text-[#181a1f] shadow-2xs dark:bg-[#2b3142] dark:text-[#f3f6fc]'
                    : 'text-[#6c737f] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]'
                }`}
              >
                {mode === 'reader' ? '精读' : 'AI Copilot'}
              </button>
            ))}
          </div>

          {focusMode && (hasPrev || hasNext) && (
            <div className="ml-1 inline-flex items-center gap-0.5">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={onNavigatePrev}
                title="上一篇 (K)"
                aria-label="上一篇"
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#5c6370] hover:bg-[#f1f3f6] disabled:opacity-30 dark:text-[#9aa4b8] dark:hover:bg-[#242938]"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                disabled={!hasNext}
                onClick={onNavigateNext}
                title="下一篇 (J)"
                aria-label="下一篇"
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#5c6370] hover:bg-[#f1f3f6] disabled:opacity-30 dark:text-[#9aa4b8] dark:hover:bg-[#242938]"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </div>

        {paneMode === 'reader' && selectedItem && (
          <div className="flex items-center gap-1">
            {/* Typography Customization Popover */}
            <div ref={typoRef} className="relative">
              <button
                type="button"
                title="排版与字体设置"
                aria-label="排版与字体设置"
                aria-expanded={typoOpen}
                onClick={() => setTypoOpen((open) => !open)}
                className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                  typoOpen
                    ? 'bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                    : 'text-[#5c6370] hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]'
                }`}
              >
                <Type size={14} />
              </button>

              {typoOpen && (
                <div className="absolute right-0 z-30 mt-2 w-[264px] rounded-2xl border border-[#e6e8ee] bg-white p-4 shadow-[0_12px_32px_rgba(15,23,42,0.14)] dark:border-[#2c3345] dark:bg-[#1c202c]">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">精读排版</span>
                    <button
                      type="button"
                      onClick={onResetReaderPrefs}
                      className="text-[11.5px] font-medium text-[#0b57d0] hover:underline dark:text-[#8ab4f8]"
                    >
                      恢复默认
                    </button>
                  </div>

                  <div className="space-y-3 text-[12px]">
                    <div>
                      <div className="mb-1.5 text-[11px] font-medium text-[#6c737f] dark:text-[#8f99ad]">字号</div>
                      <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#f1f3f6] p-0.5 dark:bg-[#131620]">
                        {([['sm', '小'], ['md', '适中'], ['lg', '大']] as const).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            aria-pressed={readerPrefs.fontSize === val}
                            onClick={() => onReaderPrefsChange((p) => ({ ...p, fontSize: val }))}
                            className={`rounded-lg py-1.5 font-medium transition-colors ${
                              readerPrefs.fontSize === val
                                ? 'bg-white text-[#181a1f] shadow-2xs dark:bg-[#2b3142] dark:text-[#f3f6fc]'
                                : 'text-[#5c6370] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-[11px] font-medium text-[#6c737f] dark:text-[#8f99ad]">行距</div>
                      <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#f1f3f6] p-0.5 dark:bg-[#131620]">
                        {([['compact', '紧凑'], ['normal', '舒适'], ['relaxed', '宽松']] as const).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            aria-pressed={readerPrefs.lineHeight === val}
                            onClick={() => onReaderPrefsChange((p) => ({ ...p, lineHeight: val }))}
                            className={`rounded-lg py-1.5 font-medium transition-colors ${
                              readerPrefs.lineHeight === val
                                ? 'bg-white text-[#181a1f] shadow-2xs dark:bg-[#2b3142] dark:text-[#f3f6fc]'
                                : 'text-[#5c6370] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-[11px] font-medium text-[#6c737f] dark:text-[#8f99ad]">字体</div>
                      <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#f1f3f6] p-0.5 dark:bg-[#131620]">
                        {([['sans', '无衬线'], ['serif', '衬线体']] as const).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            aria-pressed={readerPrefs.fontFamily === val}
                            onClick={() => onReaderPrefsChange((p) => ({ ...p, fontFamily: val }))}
                            className={`rounded-lg py-1.5 font-medium transition-colors ${
                              readerPrefs.fontFamily === val
                                ? 'bg-white text-[#181a1f] shadow-2xs dark:bg-[#2b3142] dark:text-[#f3f6fc]'
                                : 'text-[#5c6370] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={pending.has(`item-${selectedItem.id}`)}
              title={selectedItem.is_starred ? '取消收藏 (S)' : '收藏 (S)'}
              aria-label={selectedItem.is_starred ? '取消收藏' : '收藏'}
              onClick={() => handleUpdateItem(selectedItem, { is_starred: !selectedItem.is_starred })}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                selectedItem.is_starred
                  ? 'bg-[#fef7e0] text-[#d97706] dark:bg-[#3a2e12] dark:text-[#fbbf24]'
                  : 'text-[#5c6370] hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]'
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
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]"
            >
              <CheckCheck size={15} />
            </button>

            <button
              type="button"
              disabled={pending.has(`item-${selectedItem.id}`)}
              title="不感兴趣 (X)"
              aria-label="不感兴趣"
              onClick={() => void handleUpdateItem(selectedItem, { is_dismissed: true })}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]"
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
                  feedbackOpen
                    ? 'bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                    : 'text-[#5c6370] hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]'
                }`}
              >
                <SlidersHorizontal size={14} />
              </button>

              {feedbackOpen && (
                <div className="absolute right-0 z-30 mt-2 w-[290px] rounded-2xl border border-[#e6e8ee] bg-white p-4 shadow-[0_12px_32px_rgba(15,23,42,0.12)] dark:border-[#2c3345] dark:bg-[#1c202c]">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">偏好反馈</span>
                    <button
                      type="button"
                      aria-label="关闭偏好反馈"
                      onClick={() => setFeedbackOpen(false)}
                      className="rounded-full p-1 text-[#6c737f] hover:bg-[#f1f3f6] dark:text-[#8f99ad] dark:hover:bg-[#242938]"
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
                        className="min-w-0 rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-2.5 py-2 text-[#181a1f] outline-none focus:border-[#0b57d0] dark:border-[#2c3345] dark:bg-[#131620] dark:text-[#eceff4]"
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
                        className="rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-2.5 py-2 text-[#181a1f] outline-none focus:border-[#0b57d0] dark:border-[#2c3345] dark:bg-[#131620] dark:text-[#eceff4]"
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
                      className="w-full rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-3 py-2 text-[#181a1f] outline-none focus:border-[#0b57d0] dark:border-[#2c3345] dark:bg-[#131620] dark:text-[#eceff4]"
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
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#e6f4ea] px-3 py-2 font-medium text-[#137333] hover:bg-[#d4edda] disabled:opacity-50 dark:bg-[#132f1e] dark:text-[#6dd58c] dark:hover:bg-[#194029]"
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
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#fce8e6] px-3 py-2 font-medium text-[#c5221f] hover:bg-[#f9d6d2] disabled:opacity-50 dark:bg-[#3a1a1d] dark:text-[#f28b82] dark:hover:bg-[#4a2226]"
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
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]"
              title="复制链接"
              aria-label="复制链接"
            >
              <Copy size={14} />
            </button>

            {!focusMode && (
              <button
                type="button"
                onClick={() => setExpandedItemId((id) => (id === selectedItem.id ? null : selectedItem.id))}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#5c6370] transition-colors hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]"
                title={isExpanded ? '退出宽屏' : '宽屏展开 (F)'}
                aria-label={isExpanded ? '退出宽屏' : '宽屏展开'}
              >
                {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFocusMode}
              title={focusMode ? '退出专注阅读 (Z)' : '专注阅读模式 (Z)'}
              aria-label={focusMode ? '退出专注阅读' : '专注阅读模式'}
              aria-pressed={focusMode}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                focusMode
                  ? 'bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                  : 'text-[#5c6370] hover:bg-[#f1f3f6] dark:text-[#9aa4b8] dark:hover:bg-[#242938]'
              }`}
            >
              <Focus size={14} />
            </button>

            {/^https?:\/\//i.test(selectedItem.url) && (
              <a
                href={selectedItem.url}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-1 inline-flex h-8 items-center gap-1 rounded-full bg-[#e8f0fe] px-3 text-[12px] font-medium text-[#0b57d0] transition-colors hover:bg-[#d2e3fc] dark:bg-[#1d2d4a] dark:text-[#9ec5fe] dark:hover:bg-[#253a60]"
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
            <div className={focusMode || isExpanded ? 'mx-auto max-w-[700px]' : ''}>
              {/* Meta Row */}
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#6c737f] dark:text-[#8f99ad]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#3c4043] dark:text-[#d8dee9]">
                  <SourceTypeIcon type={selectedItem.source_type} size={13} />
                  {selectedItem.source_name}
                </span>
                <span className="text-[#d0d5dd] dark:text-[#3b4254]">·</span>
                <span>{sourceTypeLabel(selectedItem.source_type)}</span>
                <span className="text-[#d0d5dd] dark:text-[#3b4254]">·</span>
                <time dateTime={selectedItem.published_at ?? selectedItem.fetched_at}>
                  {relativeTime(selectedItem.published_at ?? selectedItem.fetched_at)}
                </time>
              </div>

              {/* Editorial Title */}
              <h2
                style={{ fontFamily: 'var(--reader-font-family)' }}
                className="mt-3 text-[22px] leading-[1.38] font-semibold tracking-[-0.02em] text-[#181a1f] dark:text-[#f3f6fc]"
              >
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
                    className="group/tag inline-flex items-center rounded-full bg-[#f1f3f6] transition-colors hover:bg-[#e7ebf1] dark:bg-[#1e222e] dark:hover:bg-[#2a3040]"
                  >
                    <button
                      type="button"
                      aria-pressed={activeTag?.trim().toLowerCase() === tag.trim().toLowerCase()}
                      onClick={() => onTagClick(tag)}
                      className={`rounded-full px-2.5 py-1 text-[11.5px] ${
                        activeTag?.trim().toLowerCase() === tag.trim().toLowerCase()
                          ? 'bg-[#dce8fc] font-medium text-[#0842a0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                          : 'text-[#4a4f59] dark:text-[#b5bcc9]'
                      }`}
                    >
                      #{tag}
                    </button>
                    <button
                      type="button"
                      title={`屏蔽标签 #${tag}`}
                      aria-label={`屏蔽标签 ${tag}`}
                      onClick={() => void onMuteTag(tag)}
                      className="mr-1 hidden h-4 w-4 items-center justify-center rounded-full text-[#6c737f] hover:bg-[#d8dee6] hover:text-[#181a1f] group-hover/tag:inline-flex dark:text-[#8f99ad] dark:hover:bg-[#343b4e] dark:hover:text-white"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>

              {/* On-demand Score Explanation Drawer */}
              {reasonsOpen && (
                <div className="mt-3 rounded-xl border border-[#e6e8ee] bg-[#f8f9fb] px-3.5 py-2.5 text-[12px] text-[#4a4f59] dark:border-[#272c3a] dark:bg-[#1b1f2b] dark:text-[#b5bcc9]">
                  <div className="mb-1 font-medium text-[#181a1f] dark:text-[#f3f6fc]">排序依据</div>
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
              <div className="mt-5 rounded-2xl border border-[#e6eaf2] bg-[#f7f9fc] p-5 dark:border-[#262d3f] dark:bg-[#1a1f2c]">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0b57d0] dark:text-[#8ab4f8]">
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
                      className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11.5px] font-medium text-[#0b57d0] ring-1 ring-[#dce3ef] transition-colors hover:bg-[#e8f0fe] disabled:opacity-50 dark:bg-[#23293a] dark:text-[#9ec5fe] dark:ring-[#323a50] dark:hover:bg-[#2c344a]"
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
                      className="rounded-full bg-white px-3 py-1 text-[11.5px] font-medium text-[#4a4f59] ring-1 ring-[#e6e8ee] transition-colors hover:bg-[#f1f3f6] dark:bg-[#23293a] dark:text-[#d8dee9] dark:ring-[#323a50] dark:hover:bg-[#2c344a]"
                    >
                      追问这篇
                    </button>
                  </div>
                </div>

                <div className="mt-3">
                  {selectedItem.summary.trim() ? (
                    <MarkdownView content={selectedItem.summary} compact />
                  ) : (
                    <p className="text-[13.5px] leading-relaxed text-[#6c737f] dark:text-[#8f99ad]">
                      该条目暂无摘要，可点击下方「抓取全文」或右上角「原文」阅读完整内容。
                    </p>
                  )}
                </div>

                {selectedItem.deep_analysis && (
                  <div className="mt-4 border-t border-[#e3e8f2] pt-4 dark:border-[#2a3245]">
                    <div className="mb-2 text-[11.5px] font-semibold tracking-wide text-[#0b57d0] dark:text-[#8ab4f8]">
                      AI 深度精读
                    </div>
                    <MarkdownView content={selectedItem.deep_analysis} compact />
                  </div>
                )}
              </div>

              {/* Full Article Reader Section */}
              <NoteCard key={selectedItem.id} item={selectedItem} saving={pending.has(`item-${selectedItem.id}`)} onSave={handleUpdateItem} />
              <section className="mt-6" aria-label="正文全文">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eff1f5] pb-3 dark:border-[#242938]">
                  <div className="flex items-center gap-2">
                    <h3 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">
                      <BookOpen size={15} className="text-[#0b57d0] dark:text-[#8ab4f8]" />
                      <span>原文正文</span>
                    </h3>
                    {selectedItem.full_content.trim() && (
                      <span className="text-[11.5px] text-[#6c737f] dark:text-[#8f99ad]">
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
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#0842a0] disabled:opacity-50 dark:bg-[#2563eb] dark:hover:bg-[#1d4ed8]"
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
                    <MarkdownView content={selectedItem.full_content} useReaderPrefs />
                  </div>
                ) : (
                  <p className="mt-4 rounded-xl bg-[#f8f9fb] px-4 py-3.5 text-[13px] leading-relaxed text-[#6c737f] dark:bg-[#1b1f2b] dark:text-[#8f99ad]">
                    按需抓取网页正文并保留标题、列表与代码块排版。快捷键{' '}
                    <kbd className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] ring-1 ring-[#e6e8ee] dark:bg-[#252a38] dark:text-[#d8dee9] dark:ring-[#363e54]">
                      F
                    </kbd>{' '}
                    快速抓取正文，
                    <kbd className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] ring-1 ring-[#e6e8ee] dark:bg-[#252a38] dark:text-[#d8dee9] dark:ring-[#363e54]">
                      Z
                    </kbd>{' '}
                    切换专注阅读模式。
                  </p>
                )}
              </section>

              {/* Related Cross-Source Mentions */}
              {selectedItem.related_sources.length > 0 && (
                <section className="mt-7 rounded-2xl border border-[#eff1f5] bg-[#f8f9fb] p-4 dark:border-[#242938] dark:bg-[#1b1f2b]">
                  <h3 className="text-[12.5px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">
                    同时被其他 {selectedItem.related_sources.length} 个来源收录
                  </h3>
                  <ul className="mt-2.5 space-y-2 text-[12px] text-[#4a4f59] dark:text-[#b5bcc9]">
                    {selectedItem.related_sources.map((source) => (
                      <li key={source.item_id} className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[#181a1f] dark:text-[#eceff4]">{source.source_name}</span>
                        <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] text-[#6c737f] ring-1 ring-[#e6e8ee] dark:bg-[#23293a] dark:text-[#9aa4b8] dark:ring-[#323a50]">
                          {sourceTypeLabel(source.source_type)}
                        </span>
                        <span className="text-[#80868b] dark:text-[#7f889c]">
                          {relativeTime(source.published_at ?? source.fetched_at)}
                        </span>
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
                </section>
              )}
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f1f3f6] text-[#0b57d0] dark:bg-[#1e222e] dark:text-[#8ab4f8]">
              <BookOpen size={24} />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">选择一篇动态开始精读</h3>
            <p className="mt-1.5 max-w-[260px] text-[13px] leading-relaxed text-[#6c737f] dark:text-[#8f99ad]">
              支持 <kbd className="rounded bg-[#f1f3f6] px-1.5 py-0.5 font-mono text-[11px] dark:bg-[#23293a]">J/K</kbd> 上下切换、
              <kbd className="rounded bg-[#f1f3f6] px-1.5 py-0.5 font-mono text-[11px] dark:bg-[#23293a]">F</kbd> 抓全文、
              <kbd className="rounded bg-[#f1f3f6] px-1.5 py-0.5 font-mono text-[11px] dark:bg-[#23293a]">Z</kbd> 专注阅读、
              <kbd className="rounded bg-[#f1f3f6] px-1.5 py-0.5 font-mono text-[11px] dark:bg-[#23293a]">C</kbd> 唤起 Copilot。
            </p>
            <div className="mt-5 flex items-center gap-4 text-[12px] text-[#6c737f] dark:text-[#8f99ad]">
              <span>活跃源 {enabledCount} 个</span>
              <span>·</span>
              <span>{digest?.date ?? '今日'}</span>
            </div>
          </div>
        ))}
    </aside>
  )
}

function NoteCard({ item, saving, onSave }: {
  item: Item; saving: boolean
  onSave: (item: Item, flags: { user_note: string }) => Promise<void>
}) {
  const [draft, setDraft] = useState(item.user_note)
  const loading = item.has_note && !item.user_note
  useEffect(() => { setDraft(item.user_note) }, [item.user_note, item.note_updated_at])
  const save = () => { if (!saving && !loading) void onSave(item, { user_note: draft }) }
  return <section aria-label="个人批注" className="mt-5 rounded-2xl border border-[#e6e8ee] bg-[#f8f9fb] p-4 dark:border-[#272c3a] dark:bg-[#1b1f2b]">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-[#181a1f] dark:text-[#f3f6fc]">个人批注</h3>
      <span className="text-xs text-[#6c737f] dark:text-[#9aa4b8]">{loading ? '加载批注中…' : item.note_updated_at ? `最近保存：${new Date(item.note_updated_at).toLocaleString()}` : '记录你的思考'}</span>
    </div>
    <textarea aria-label="编辑个人批注" maxLength={4000} rows={4} value={draft} disabled={loading || saving}
      onChange={event => setDraft(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); save() }
      }} placeholder="写下阅读收获、疑问或后续行动…"
      className="w-full resize-y rounded-xl border border-[#d0d5dd] bg-white p-3 text-sm text-[#181a1f] disabled:opacity-50 dark:border-[#323a50] dark:bg-[#131620] dark:text-[#eceff4]" />
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <span className="mr-auto text-[#6c737f] dark:text-[#9aa4b8]">{draft.length}/4000 · Ctrl / Cmd + Enter 保存</span>
      <button type="button" disabled={saving || loading || (!item.has_note && !draft)} onClick={() => {
        if (item.has_note) void onSave(item, { user_note: '' })
        else setDraft('')
      }} className="rounded-full px-3 py-1.5 text-[#5f6368] hover:bg-[#e9eef6] disabled:opacity-40 dark:text-[#b5bcc9] dark:hover:bg-[#2b3142]">清空</button>
      <button type="button" disabled={saving || loading || draft === item.user_note} onClick={save}
        className="inline-flex items-center gap-1 rounded-full bg-[#0b57d0] px-3 py-1.5 text-white disabled:opacity-40">{saving && <LoaderCircle size={12} className="spin" />}{saving ? '保存中…' : '保存批注'}</button>
    </div>
  </section>
}
