import { useEffect, useRef, useState, type FormEvent } from 'react'
import { LoaderCircle, X } from 'lucide-react'
import { api, type Source, type SourceType } from '../api/client'
import { getErrorMessage } from './shared'

export default function SourceModal({
  onClose,
  onCreated,
  onSaved,
  source,
}: {
  onClose: () => void
  onCreated?: () => void
  onSaved?: () => void
  source?: Source | null
}) {
  const [type, setType] = useState<SourceType>(source?.type ?? 'rss')
  const [name, setName] = useState(source?.name ?? '')
  const [category, setCategory] = useState(source?.category ?? '未分类')
  const [url, setUrl] = useState(String(source?.config.url ?? ''))
  const [repo, setRepo] = useState(String(source?.config.repo ?? ''))
  const [limit, setLimit] = useState(Number(source?.config.limit ?? 30))
  const [days, setDays] = useState(Number(source?.config.days ?? 7))
  const [language, setLanguage] = useState(String(source?.config.language ?? ''))
  const [trendingLimit, setTrendingLimit] = useState(Number(source?.config.limit ?? 15))
  const [enabled, setEnabled] = useState(source?.enabled ?? true)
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
      const body = {
        name: name.trim(),
        category: category.trim() || '未分类',
        type,
        enabled,
        config:
          { ...(source?.config ?? {}), ...(type === 'rss'
            ? { url: url.trim() }
            : type === 'github_releases'
              ? { repo: repo.trim() }
              : type === 'github_trending'
                ? { days, language: language.trim(), limit: trendingLimit }
                : { limit }) },
      }
      if (source) {
        await api.updateSource(source.id, {
          name: body.name, category: body.category, config: body.config, enabled: body.enabled,
        })
      } else await api.createSource(body)
      const notifySaved = onSaved ?? onCreated
      notifySaved?.()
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
      className="m3-dialog m-auto w-[440px] max-w-[calc(100vw-32px)] rounded-[28px] border-0 bg-white p-7 text-[#1f1f1f] shadow-2xl dark:bg-[#161922] dark:text-[#eceff4]"
    >
      <form onSubmit={handleSubmit}>
        <div className="flex items-center justify-between">
          <h2 id="modal-title" className="text-[20px] font-medium text-[#1f1f1f] dark:text-[#f3f6fc]">
            {source ? '编辑信息源' : '添加信息源'}
          </h2>
          <button
            type="button"
            aria-label="关闭"
            disabled={saving}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#5f6368] hover:bg-[#f0f4f9] dark:text-[#8f99ad] dark:hover:bg-[#242938]"
          >
            <X size={18} />
          </button>
        </div>
        <p className="mt-1 text-[13px] text-[#5f6368] dark:text-[#8f99ad]">
          支持 RSS 订阅、GitHub Releases、GitHub 热门项目与 Hacker News。
        </p>

        <div className="mt-5 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-[#444746] dark:text-[#b5bcc9]">
            名称
            <input
              autoFocus
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：阮一峰科技周刊"
              className="rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-[14px] text-[#1f1f1f] outline-none transition-colors focus:border-[#0b57d0] focus:ring-2 focus:ring-[#0b57d0]/15 dark:border-[#323a50] dark:bg-[#131620] dark:text-[#eceff4]"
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
              disabled={!!source}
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
            启用信息源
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
            <span>{saving ? '保存中…' : source ? '保存修改' : '添加信息源'}</span>
          </button>
        </div>
      </form>
    </dialog>
  )
}
