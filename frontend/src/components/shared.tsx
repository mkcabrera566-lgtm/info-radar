import { Inbox, Sparkles, Circle, Star, TrendingUp, GitBranch, Flame, Rss, Newspaper } from 'lucide-react'
import type { SourceType } from '../api/client'

export const VIEWS = [
  { id: 'briefing', name: '今日简报', icon: Newspaper },
  { id: 'all', name: '全部动态', icon: Inbox },
  { id: 'today', name: '今日精选', icon: Sparkles },
  { id: 'unread', name: '未读', icon: Circle },
  { id: 'starred', name: '已收藏', icon: Star },
] as const

export type View = (typeof VIEWS)[number]['id']

export const PAGE_SIZE = 30

export const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : '操作失败，请重试'

export function SourceTypeIcon({ type, size = 15 }: { type: SourceType; size?: number }) {
  if (type === 'github_trending') return <TrendingUp size={size} className="shrink-0 text-[#137333] dark:text-[#6dd58c]" />
  if (type === 'github_releases') return <GitBranch size={size} className="shrink-0 text-[#444746] dark:text-[#b5bcc9]" />
  if (type === 'hackernews') return <Flame size={size} className="shrink-0 text-[#ea8600] dark:text-[#fbbc04]" />
  return <Rss size={size} className="shrink-0 text-[#1a73e8] dark:text-[#6ea8fe]" />
}

export function sourceTypeLabel(type: SourceType) {
  if (type === 'github_trending') return 'GitHub 热门项目'
  if (type === 'github_releases') return 'GitHub Releases'
  if (type === 'hackernews') return 'Hacker News'
  return 'RSS / Atom'
}

export function scoreBadgeStyle(score: number) {
  if (score >= 8) {
    return 'bg-[#e6f4ea] text-[#137333] dark:bg-[#132f1e] dark:text-[#6dd58c]'
  }
  if (score >= 5) {
    return 'bg-[#e8f0fe] text-[#1967d2] dark:bg-[#1a2b49] dark:text-[#8ab4f8]'
  }
  return 'bg-[#f1f3f4] text-[#5f6368] dark:bg-[#232836] dark:text-[#9aa4b8]'
}
