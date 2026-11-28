import { useState, type Dispatch, type SetStateAction } from 'react'
import { ChevronDown, ChevronRight, FolderDown, Package, Pencil, Plus, Radio, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { api, relativeTime, type DigestToday, type Source, type Topic } from '../api/client'
import { VIEWS, type View, SourceTypeIcon } from './shared'

type Props = {
  onSourceDeleted: (id: number) => void
  topics: Topic[]; topicId: number | undefined
  onTopicSelect: (id: number | undefined) => void
  onTopicEdit: (topic: Topic | null) => void
  onTopicDelete: (topic: Topic) => void
  onEdit: (source: Source) => void
  onImportExport: () => void
  onOpenPacks: () => void
  setToast: (message: string) => void
  sources: Source[]
  digest: DigestToday | null
  category: string | undefined
  sourceId: number | undefined
  pending: Set<string>
  refresh: () => void
  runAction: (key: string, work: () => Promise<void>) => Promise<void>
  setPage: Dispatch<SetStateAction<number>>
  setCategory: Dispatch<SetStateAction<string | undefined>>
  setSourceId: Dispatch<SetStateAction<number | undefined>>
  enabledCount: number
  view: View
  setView: Dispatch<SetStateAction<View>>
  setModalOpen: Dispatch<SetStateAction<boolean>>
}

export default function SourceSidebar({
  onSourceDeleted,
  topics,
  topicId,
  onTopicSelect,
  onTopicEdit,
  onTopicDelete,
  sources,
  digest,
  category,
  sourceId,
  pending,
  refresh,
  runAction,
  setPage,
  setCategory,
  setSourceId,
  enabledCount,
  view,
  setView,
  setModalOpen,
  onEdit,
  onImportExport,
  onOpenPacks,
  setToast,
}: Props) {
  const [topicsExpanded, setTopicsExpanded] = useState(true)
  const [sourcesExpanded, setSourcesExpanded] = useState(true)

  return (
    <aside className="pane-scroll flex w-[232px] shrink-0 flex-col overflow-y-auto pr-1">
      {/* Primary Views */}
      <nav className="flex flex-col gap-0.5" aria-label="视图切换">
        {VIEWS.map((v) => {
          const Icon = v.icon
          const isActive = view === v.id && topicId === undefined && sourceId === undefined && !category
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => {
                setView(v.id)
                onTopicSelect(undefined)
                setSourceId(undefined)
                setCategory(undefined)
                setPage(0)
              }}
              className={`flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors ${
                isActive
                  ? 'bg-[#e8f0fe] font-semibold text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                  : 'text-[#4a4f59] hover:bg-[#e9edf3] dark:text-[#b5bcc9] dark:hover:bg-[#1e222e]'
              }`}
            >
              <Icon size={16} className={isActive ? 'text-[#0b57d0] dark:text-[#9ec5fe]' : 'text-[#6c737f] dark:text-[#848d9f]'} />
              <span>{v.name}</span>
              {(v.id === 'briefing' || v.id === 'today') && digest && (
                <span
                  className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                    isActive
                      ? 'bg-[#0b57d0] text-white dark:bg-[#2563eb]'
                      : 'bg-[#e6e9ef] text-[#4a4f59] dark:bg-[#222736] dark:text-[#9aa4b8]'
                  }`}
                >
                  {v.id === 'briefing' ? digest.unread_high_score_count || digest.high_score_count : digest.high_score_count}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* Research Topics Section */}
      <div className="mt-5 flex items-center justify-between px-2.5 pb-1.5">
        <button
          type="button"
          onClick={() => setTopicsExpanded((open) => !open)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider text-[#6c737f] uppercase hover:text-[#181a1f] dark:text-[#848d9f] dark:hover:text-[#eceff4]"
        >
          {topicsExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>研究专题 ({topics.length})</span>
        </button>
        <button
          type="button"
          title="新建研究专题"
          aria-label="新建研究专题"
          onClick={() => onTopicEdit(null)}
          className="flex h-6 w-6 items-center justify-center rounded-lg text-[#6c737f] hover:bg-[#e9edf3] hover:text-[#181a1f] dark:text-[#848d9f] dark:hover:bg-[#1e222e] dark:hover:text-[#eceff4]"
        >
          <Plus size={14} />
        </button>
      </div>

      {topicsExpanded && (
        <div className="flex flex-col gap-0.5">
          {topics.length === 0 ? (
            <button
              type="button"
              onClick={() => onTopicEdit(null)}
              className="mx-1 rounded-xl border border-dashed border-[#d8dde6] px-3 py-2 text-left text-[12px] text-[#6c737f] transition-colors hover:border-[#0b57d0]/40 hover:bg-white hover:text-[#0b57d0] dark:border-[#2c3345] dark:text-[#848d9f] dark:hover:border-[#6ea8fe]/50 dark:hover:bg-[#1b1f2c] dark:hover:text-[#9ec5fe]"
            >
              + 创建首个长期研究专题
            </button>
          ) : (
            topics.map((topic) => {
              const isSelected = topicId === topic.id
              return (
                <div
                  key={topic.id}
                  className={`group flex items-center gap-1.5 rounded-xl px-3 py-1.5 transition-colors ${
                    isSelected
                      ? 'bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                      : 'text-[#4a4f59] hover:bg-[#e9edf3] dark:text-[#b5bcc9] dark:hover:bg-[#1e222e]'
                  }`}
                >
                  <Sparkles size={13} className={isSelected ? 'shrink-0 text-[#0b57d0]' : 'shrink-0 text-[#80868b]'} />
                  <button
                    type="button"
                    title={topic.question || topic.name}
                    onClick={() => onTopicSelect(isSelected ? undefined : topic.id)}
                    className={`min-w-0 flex-1 truncate text-left text-[13px] ${
                      isSelected ? 'font-semibold' : 'font-medium'
                    } ${!topic.enabled ? 'opacity-50 line-through' : ''}`}
                  >
                    {topic.name}
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      disabled={pending.has(`topic-${topic.id}`)}
                      aria-label={`编辑专题 ${topic.name}`}
                      onClick={() => onTopicEdit(topic)}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-[#6c737f] hover:bg-white hover:text-[#181a1f]"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={pending.has(`topic-${topic.id}`)}
                      aria-label={`删除专题 ${topic.name}`}
                      onClick={() => {
                        if (window.confirm(`删除专题「${topic.name}」及其反馈规则？`)) onTopicDelete(topic)
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-[#6c737f] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Sources Section */}
      <div className="mt-5 flex items-center justify-between px-2.5 pb-1.5">
        <button
          type="button"
          onClick={() => setSourcesExpanded((open) => !open)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider text-[#6c737f] uppercase hover:text-[#181a1f] dark:text-[#848d9f] dark:hover:text-[#eceff4]"
        >
          {sourcesExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>信息源 ({enabledCount}/{sources.length})</span>
        </button>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="精选订阅源包"
            aria-label="精选订阅源包"
            onClick={onOpenPacks}
            className="flex h-6 w-6 items-center justify-center rounded-lg text-[#0b57d0] hover:bg-[#e8f0fe] dark:text-[#8ab4f8] dark:hover:bg-[#1d2d4a]"
          >
            <Package size={13} />
          </button>
          <button
            type="button"
            title="导入 / 导出订阅"
            aria-label="导入或导出订阅"
            onClick={onImportExport}
            className="flex h-6 w-6 items-center justify-center rounded-lg text-[#6c737f] hover:bg-[#e9edf3] hover:text-[#181a1f] dark:text-[#848d9f] dark:hover:bg-[#1e222e] dark:hover:text-[#eceff4]"
          >
            <FolderDown size={13} />
          </button>
          <button
            type="button"
            title="添加信息源"
            aria-label="添加信息源"
            onClick={() => setModalOpen(true)}
            className="flex h-6 w-6 items-center justify-center rounded-lg text-[#6c737f] hover:bg-[#e9edf3] hover:text-[#181a1f] dark:text-[#848d9f] dark:hover:bg-[#1e222e] dark:hover:text-[#eceff4]"
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      {sourcesExpanded && (
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={() => {
              setSourceId(undefined)
              setCategory(undefined)
              setPage(0)
            }}
            className={`mb-0.5 flex h-8 w-full items-center gap-2 rounded-xl px-3 text-[12.5px] transition-colors ${
              sourceId === undefined && !category
                ? 'bg-[#e8f0fe]/70 font-medium text-[#0b57d0] dark:bg-[#1d2d4a]/80 dark:text-[#9ec5fe]'
                : 'text-[#5c6370] hover:bg-[#e9edf3] dark:text-[#9aa4b8] dark:hover:bg-[#1e222e]'
            }`}
          >
            <Radio size={13} />
            <span>全部信息源</span>
          </button>

          {Array.from(new Set(sources.map((source) => source.category))).map((group) => (
            <div key={group} className="mt-1">
              <button
                type="button"
                onClick={() => {
                  setCategory(category === group ? undefined : group)
                  setSourceId(undefined)
                  setPage(0)
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-1 text-left text-[11.5px] font-semibold transition-colors ${
                  category === group
                    ? 'bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                    : 'text-[#6c737f] hover:bg-[#e9edf3] dark:text-[#848d9f] dark:hover:bg-[#1e222e]'
                }`}
              >
                <span className="truncate">{group}</span>
                <span className="text-[10.5px] font-normal tabular-nums opacity-75">
                  {sources.filter((source) => source.category === group).length}
                </span>
              </button>

              {sources
                .filter((source) => source.category === group)
                .map((source) => {
                  const isSelected = sourceId === source.id
                  const isBusy = pending.has(`source-${source.id}`)
                  const isFetching = pending.has(`fetch-source-${source.id}`)
                  const status = source.health_status
                  const statusColor = {
                    healthy: 'bg-[#1e8e3e]',
                    error: 'bg-[#d93025]',
                    stale: 'bg-[#d97706]',
                    never_fetched: 'bg-[#b8c5d6]',
                    disabled: 'bg-[#cbd5e1]',
                  }[status]
                  const statusTooltip =
                    status === 'error'
                      ? `失败 ${source.consecutive_failures} 次：${source.last_error ?? '抓取失败'}`
                      : status === 'stale'
                        ? '超过 14 天无新内容'
                        : status === 'disabled'
                          ? '已停用'
                          : `最近同步：${relativeTime(source.last_success_at ?? source.last_fetched_at)}`

                  return (
                    <div
                      key={source.id}
                      className={`group flex items-center rounded-xl px-2.5 py-1.5 transition-colors ${
                        isSelected
                          ? 'bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]'
                          : 'hover:bg-[#e9edf3] dark:hover:bg-[#1e222e]'
                      }`}
                    >
                      <button
                        type="button"
                        title={statusTooltip}
                        onClick={() => {
                          setSourceId(source.id)
                          setCategory(undefined)
                          setPage(0)
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <SourceTypeIcon type={source.type} size={14} />
                        <span
                          className={`min-w-0 flex-1 truncate text-[12.5px] ${
                            source.enabled
                              ? isSelected
                                ? 'font-semibold text-[#0b57d0] dark:text-[#9ec5fe]'
                                : 'font-medium text-[#24272c] dark:text-[#d8dee9]'
                              : 'text-[#9aa0a6] line-through dark:text-[#667085]'
                          }`}
                        >
                          {source.name}
                        </span>
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusColor}`} />
                      </button>

                      {/* Clean 3-Icon Hover Bar */}
                      <div
                        className={`ml-1 flex shrink-0 items-center gap-0.5 transition-opacity group-hover:opacity-100 focus-within:opacity-100 ${
                          isFetching ? 'opacity-100' : 'opacity-0'
                        }`}
                      >
                        <button
                          type="button"
                          title="立即抓取/重试"
                          aria-label={`立即抓取/重试 ${source.name}`}
                          disabled={!source.enabled || isBusy || isFetching}
                          onClick={() =>
                            void runAction(`fetch-source-${source.id}`, async () => {
                              const result = await api.runFetch(source.id)
                              if (result.status === 'already_running') setToast('抓取任务正在后台运行，请稍后重试')
                              else if (result.errors.length)
                                setToast(`「${source.name}」抓取失败：${result.errors.map((e) => e.error).join('；')}`)
                              else setToast(`「${source.name}」抓取完成，新增 ${result.new_items} 条`)
                              refresh()
                            })
                          }
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[#6c737f] hover:bg-white hover:text-[#181a1f] disabled:opacity-40"
                        >
                          <RefreshCw size={12} className={isFetching ? 'spin' : ''} />
                        </button>
                        <button
                          type="button"
                          title="编辑信息源"
                          aria-label={`编辑 ${source.name}`}
                          disabled={isBusy || isFetching}
                          onClick={() => onEdit(source)}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[#6c737f] hover:bg-white hover:text-[#181a1f]"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          title="删除信息源"
                          aria-label={`删除 ${source.name}`}
                          disabled={isBusy}
                          onClick={() => {
                            if (window.confirm(`删除“${source.name}”及其采集条目？`)) {
                              void runAction(`source-${source.id}`, async () => {
                                await api.deleteSource(source.id)
                                if (sourceId === source.id) setSourceId(undefined)
                                onSourceDeleted(source.id)
                              })
                            }
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[#6c737f] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  )
                })}
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}
