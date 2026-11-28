import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  Package,
  RefreshCw,
  X,
} from 'lucide-react'
import { api, type SourcePack } from '../api/client'
import { getErrorMessage, SourceTypeIcon, sourceTypeLabel } from './shared'

type Props = {
  onClose: () => void
  onInstalled: (message: string) => void
  onTriggerFetch: () => void
}

export default function SourcePacksModal({ onClose, onInstalled, onTriggerFetch }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [packs, setPacks] = useState<SourcePack[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [installingId, setInstallingId] = useState<string | null>(null)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [totalNewlyImported, setTotalNewlyImported] = useState(0)

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  async function loadPacks() {
    setLoading(true)
    setError('')
    try {
      setPacks(await api.sourcePacks())
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadPacks()
  }, [])

  async function handleInstall(pack: SourcePack) {
    if (installingId) return
    setInstallingId(pack.id)
    setError('')
    try {
      const result = await api.installSourcePack(pack.id)
      const updated = await api.sourcePacks()
      setPacks(updated)
      setTotalNewlyImported((n) => n + result.imported)
      const skipPart = result.skipped > 0 ? `，跳过 ${result.skipped} 个已订阅` : ''
      onInstalled(`已订阅「${pack.name}」：新增 ${result.imported} 个源${skipPart}`)
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setInstallingId(null)
    }
  }

  function toggleExpand(packId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(packId)) next.delete(packId)
      else next.add(packId)
      return next
    })
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="source-packs-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!installingId) onClose()
      }}
      className="m3-dialog m-auto max-h-[88vh] w-[680px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[24px] border-0 bg-white p-0 text-[#181a1f] shadow-2xl dark:bg-[#161922] dark:text-[#eceff4]"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b border-[#eff1f5] px-7 py-5 dark:border-[#242938]">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#e8f0fe] text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">
            <Package size={20} />
          </div>
          <div>
            <h2 id="source-packs-title" className="text-[18px] font-semibold tracking-[-0.015em]">
              精选高质量订阅源包
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#5c6370] dark:text-[#9aa4b8]">
              按领域精选高信噪比 RSS、GitHub Releases 与热门开源项目，一键订阅并自动跳过重复项。
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="关闭"
          disabled={Boolean(installingId)}
          onClick={onClose}
          className="rounded-full p-2 text-[#5f6368] hover:bg-[#f1f3f6] disabled:opacity-40 dark:text-[#8f99ad] dark:hover:bg-[#242938]"
        >
          <X size={18} />
        </button>
      </div>

      {/* Newly Imported Action Banner */}
      {totalNewlyImported > 0 && (
        <div className="flex items-center justify-between gap-3 border-b border-[#d4edda] bg-[#eef8f1] px-7 py-3 text-[13px] text-[#137333] dark:border-[#1e462d] dark:bg-[#13291b] dark:text-[#6dd58c]">
          <span>本次已成功新增 {totalNewlyImported} 个高质量信息源，立即抓取即可充实今日简报。</span>
          <button
            type="button"
            onClick={() => {
              onClose()
              onTriggerFetch()
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#137333] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[#0f5d29] dark:bg-[#1e8e3e] dark:hover:bg-[#187633]"
          >
            <RefreshCw size={13} />
            <span>立即抓取</span>
          </button>
        </div>
      )}

      {/* Body */}
      <div className="pane-scroll max-h-[calc(88vh-150px)] overflow-y-auto px-7 py-5">
        {error && (
          <div role="alert" className="mb-4 rounded-xl bg-[#fce8e6] px-4 py-3 text-[13px] text-[#c5221f] dark:bg-[#3a1a1d] dark:text-[#f28b82]">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-14 text-[#6c737f] dark:text-[#8f99ad]">
            <LoaderCircle size={22} className="spin text-[#0b57d0] dark:text-[#8ab4f8]" />
            <span className="text-[13px]">正在加载精选源包…</span>
          </div>
        ) : (
          <div className="space-y-3.5">
            {packs.map((pack) => {
              const allInstalled = pack.installed_count >= pack.total_count
              const isInstalling = installingId === pack.id
              const isExpanded = expandedIds.has(pack.id)
              const remaining = pack.total_count - pack.installed_count

              return (
                <div
                  key={pack.id}
                  className="rounded-2xl border border-[#e6e8ee] bg-white p-4 transition-colors hover:border-[#cfd6e3] dark:border-[#262c3b] dark:bg-[#1a1e2a] dark:hover:border-[#364058]"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-[#181a1f] dark:text-[#f3f6fc]">{pack.name}</h3>
                        {pack.badge && (
                          <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11px] font-medium text-[#0b57d0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">
                            {pack.badge}
                          </span>
                        )}
                        <span className="text-[11.5px] text-[#6c737f] tabular-nums dark:text-[#8f99ad]">
                          {pack.installed_count}/{pack.total_count} 已订阅
                        </span>
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-[#5c6370] dark:text-[#9aa4b8]">
                        {pack.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={allInstalled || Boolean(installingId)}
                      onClick={() => void handleInstall(pack)}
                      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium transition-colors ${
                        allInstalled
                          ? 'bg-[#eef8f1] text-[#137333] dark:bg-[#132f1e] dark:text-[#6dd58c]'
                          : 'bg-[#0b57d0] text-white hover:bg-[#0842a0] disabled:opacity-50 dark:bg-[#2563eb] dark:hover:bg-[#1d4ed8]'
                      }`}
                    >
                      {isInstalling ? (
                        <>
                          <LoaderCircle size={14} className="spin" />
                          <span>订阅中…</span>
                        </>
                      ) : allInstalled ? (
                        <>
                          <Check size={14} />
                          <span>已全部订阅</span>
                        </>
                      ) : (
                        <span>{pack.installed_count > 0 ? `补全其余 ${remaining} 源` : `一键订阅 (${pack.total_count})`}</span>
                      )}
                    </button>
                  </div>

                  {/* Expandable Source Preview */}
                  <div className="mt-3 border-t border-[#f2f4f7] pt-2.5 dark:border-[#252b3b]">
                    <button
                      type="button"
                      onClick={() => toggleExpand(pack.id)}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[#5f6368] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]"
                    >
                      <span>{isExpanded ? '收起源列表' : `查看包含的 ${pack.total_count} 个信息源`}</span>
                      {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>

                    {isExpanded && (
                      <ul className="mt-2.5 space-y-1.5 rounded-xl bg-[#f8fafe] p-3 dark:bg-[#131722]">
                        {pack.sources.map((src, index) => (
                          <li
                            key={`${pack.id}-${index}`}
                            className="flex items-center justify-between gap-2 text-[12px]"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <SourceTypeIcon type={src.type} size={13} />
                              <span className="truncate font-medium text-[#181a1f] dark:text-[#eceff4]">{src.name}</span>
                              {src.description && (
                                <span className="hidden truncate text-[#6c737f] dark:text-[#8f99ad] sm:inline">
                                  — {src.description}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="text-[11px] text-[#80868b] dark:text-[#7f889c]">
                                {sourceTypeLabel(src.type)}
                              </span>
                              {src.installed && (
                                <span className="rounded-full bg-[#e6f4ea] px-2 py-0.5 text-[10.5px] font-medium text-[#137333] dark:bg-[#132f1e] dark:text-[#6dd58c]">
                                  已订阅
                                </span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </dialog>
  )
}
