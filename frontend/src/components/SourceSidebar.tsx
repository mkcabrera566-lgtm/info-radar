import type { Dispatch, SetStateAction } from 'react'
import { Plus, Radio, Trash2 } from 'lucide-react'
import { api, relativeTime, type DigestToday, type Source } from '../api/client'
import { VIEWS, type View, SourceTypeIcon } from './shared'

type Props = {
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
}: Props) {
  return (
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
  )
}
