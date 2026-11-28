export type ItemSortBy = 'relevance' | 'latest'
export type FeedbackScope = 'global' | 'topic' | 'source'
export type FeedbackTargetType = 'tag' | 'keyword' | 'source'
export type FeedbackSentiment = 'boost' | 'demote'
export interface TopicCreate {
  name: string; question?: string; keywords?: string[]; exclude_keywords?: string[]
  preferred_source_ids?: number[]; enabled?: boolean
}
export interface Topic extends Required<TopicCreate> {
  id: number; version: number; created_at: string; updated_at: string
}
export interface FeedbackRuleCreate {
  scope: FeedbackScope; scope_id?: number | null; target_type: FeedbackTargetType
  target_value: string; sentiment: FeedbackSentiment; reason?: string
}
export interface FeedbackRule extends Omit<FeedbackRuleCreate, 'scope_id' | 'reason'> {
  id: number; scope_id: number | null; reason: string; created_at: string
}
export type NoiseMode = 'active' | 'dismissed' | 'muted'
export interface MuteRule { id: number; keyword: string; created_at: string }
export type SourceType = 'rss' | 'github_releases' | 'hackernews' | 'github_trending'
export type SourceHealthStatus = 'healthy' | 'error' | 'stale' | 'disabled' | 'never_fetched'
export interface ImportSourcesResult { imported: number; skipped: number; errors: string[] }
export interface SourcesExport { version: number; exported_at: string; sources: SourceCreate[] }
export type CopilotScope = 'item' | 'feed'
export interface CopilotMessage { role: 'user' | 'assistant'; content: string }
export interface CopilotReference {
  id: number; title: string; source_name: string; source_category: string; score: number; url: string
}
export interface CopilotChatRequest {
  scope: CopilotScope; question: string; item_id?: number; category?: string; source_id?: number; history?: CopilotMessage[]
}
export interface CopilotChatResponse {
  answer: string; scope: CopilotScope; mode: 'llm' | 'fallback'; references: CopilotReference[]
}
export interface Source {
  last_success_at: string | null; consecutive_failures: number; next_retry_at: string | null
  last_new_items_at: string | null; health_status: SourceHealthStatus
  id: number; name: string; category: string; type: SourceType; config: Record<string, unknown>; enabled: boolean
  last_fetched_at: string | null; last_error: string | null; created_at: string
}
export interface RelatedSource {
  item_id: number; source_id: number; source_name: string; source_type: SourceType
  source_category: string; url: string; published_at: string | null; fetched_at: string
}
export interface Item {
  user_note: string; note_updated_at: string | null; has_note: boolean
  effective_score: number; score_reasons: string[]
  has_full_content: boolean; has_deep_analysis: boolean
  canonical_url: string; duplicate_count: number; related_sources: RelatedSource[]
  is_dismissed: boolean; muted_by: string[]
  id: number; source_id: number; source_name: string; source_type: SourceType; source_category: string; deep_analysis: string; full_content: string
  title: string; url: string; summary: string; score: number; tags: string[]
  published_at: string | null; fetched_at: string; is_read: boolean; is_starred: boolean
}
export interface DigestToday {
  date: string; since_utc: string; total_today: number; high_score_count: number
  unread_high_score_count: number; briefing_headline: string
  category_breakdown: Array<{ category: string; total: number; high_score: number }>
  hot_tags: Array<{ tag: string; count: number }>
  top_items: Item[]; fallback_items: Item[]
}
export interface DigestBriefing { date: string; mode: 'llm' | 'fallback'; content: string; item_count: number }
export interface SourcePackItem {
  name: string; type: SourceType; category: string; config: Record<string, unknown>; description: string; installed: boolean
}
export interface SourcePack {
  id: string; name: string; description: string; category: string; badge: string
  total_count: number; installed_count: number; sources: SourcePackItem[]
}
export interface FetchRunResult {
  status: 'completed' | 'already_running'; sources_processed: number; new_items: number
  errors: Array<{ source_id: number; error: string }>
}
export interface ItemQuery {
  topic_id?: number
  include_content?: boolean
  dedup?: boolean
  sort_by?: ItemSortBy; tag?: string
  noise_mode?: NoiseMode
  category?: string; source_id?: number; min_score?: number; is_read?: boolean; is_starred?: boolean
  since?: string; q?: string; limit?: number; offset?: number
}
export interface MarkReadRequest {
  item_ids?: number[] | null
  source_id?: number; category?: string; topic_id?: number; tag?: string
  min_score?: number; since?: string; q?: string
}
export interface SourceCreate { category?: string; name: string; type: SourceType; config: Record<string, unknown>; enabled?: boolean }
const base = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api').replace(/\/$/, '')
async function request<T>(path: string, init?: RequestInit, text = false): Promise<T> {
  const response = await fetch(`${base}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : `请求失败（${response.status}），请稍后重试`)
  }
  return (text ? response.text() : response.json()) as Promise<T>
}
export type MarkdownExportScope = 'starred' | 'topic' | 'today' | 'notes'
export interface MarkdownExportRequest {
  scope: MarkdownExportScope; topic_id?: number; title?: string
  include_ai_summary?: boolean; include_deep_analysis?: boolean; include_notes?: boolean; limit?: number
}
export interface MarkdownExportResponse { filename: string; title: string; item_count: number; content: string }

export const api = {
  exportMarkdown: (body: MarkdownExportRequest) => request<MarkdownExportResponse>('/export/markdown', { method: 'POST', body: JSON.stringify(body) }),
  markItemsRead: (body: MarkReadRequest = {}) => request<{ updated: number }>('/items/mark-read', { method: 'POST', body: JSON.stringify(body) }),
  topics: () => request<Topic[]>('/topics'),
  createTopic: (body: TopicCreate) => request<Topic>('/topics', { method: 'POST', body: JSON.stringify(body) }),
  updateTopic: (id: number, body: Partial<TopicCreate>) => request<Topic>(`/topics/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteTopic: (id: number) => request<{ deleted: true }>(`/topics/${id}`, { method: 'DELETE' }),
  feedbackRules: (query: { scope?: FeedbackScope; scope_id?: number } = {}) => {
    const params = new URLSearchParams()
    Object.entries(query).forEach(([key, value]) => { if (value !== undefined) params.set(key, String(value)) })
    return request<FeedbackRule[]>(`/feedback-rules?${params}`)
  },
  createFeedbackRule: (body: FeedbackRuleCreate) => request<FeedbackRule>('/feedback-rules', { method: 'POST', body: JSON.stringify(body) }),
  deleteFeedbackRule: (id: number) => request<{ deleted: true }>(`/feedback-rules/${id}`, { method: 'DELETE' }),
  exportOpml: () => request<string>('/sources/export/opml', undefined, true),
  importOpml: (opml: string) => request<ImportSourcesResult>('/sources/import/opml', { method: 'POST', body: JSON.stringify({ opml }) }),
  exportSourcesJson: () => request<SourcesExport>('/sources/export/json'),
  importSourcesJson: (sources: SourceCreate[]) => request<ImportSourcesResult>('/sources/import/json', { method: 'POST', body: JSON.stringify({ sources }) }),
  muteRules: () => request<MuteRule[]>('/mute-rules'),
  createMuteRule: (keyword: string) => request<MuteRule>('/mute-rules', { method: 'POST', body: JSON.stringify({ keyword }) }),
  deleteMuteRule: (id: number) => request<{ deleted: true }>(`/mute-rules/${id}`, { method: 'DELETE' }),
  copilotChat: (body: CopilotChatRequest) => request<CopilotChatResponse>('/copilot/chat', { method: 'POST', body: JSON.stringify(body) }),
  sources: () => request<Source[]>('/sources'),
  createSource: (body: SourceCreate) => request<Source>('/sources', { method: 'POST', body: JSON.stringify(body) }),
  updateSource: (id: number, body: Partial<Omit<SourceCreate, 'type'>>) => request<Source>(`/sources/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSource: (id: number) => request<{ deleted: true }>(`/sources/${id}`, { method: 'DELETE' }),
  items: (query: ItemQuery, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    Object.entries(query).forEach(([key, value]) => { if (value !== undefined) params.set(key, String(value)) })
    return request<{ items: Item[]; total: number }>(`/items?${params}`, { signal })
  },
  getItem: (id: number, topicId?: number) => request<Item>(`/items/${id}${topicId === undefined ? '' : `?topic_id=${topicId}`}`),
  updateItem: (id: number, body: { is_read?: boolean; is_starred?: boolean; is_dismissed?: boolean; user_note?: string }) => request<Item>(`/items/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  extractItem: (id: number, force = false) => request<Item>(`/items/${id}/extract`, { method: 'POST', body: JSON.stringify({ force }) }),
  analyzeItem: (id: number, force = false) => request<Item>(`/items/${id}/analyze`, { method: 'POST', body: JSON.stringify({ force }) }),
  resummarize: (payload: { limit?: number; min_score?: number; category?: string } = {}) => request<{ updated: number; failed: number }>('/items/resummarize', { method: 'POST', body: JSON.stringify(payload) }),
  digest: () => request<DigestToday>('/digest/today'),
  digestBriefing: () => request<DigestBriefing>('/digest/briefing', { method: 'POST' }),
  sourcePacks: () => request<SourcePack[]>('/source-packs'),
  installSourcePack: (packId: string) => request<ImportSourcesResult>(`/source-packs/${encodeURIComponent(packId)}/install`, { method: 'POST' }),
  runFetch: (source_id?: number) => request<FetchRunResult>('/fetch/run', { method: 'POST', body: JSON.stringify(source_id === undefined ? {} : { source_id }) }),
}
export function relativeTime(value: string | null): string {
  if (!value) return '尚未抓取'
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return '时间未知'
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`
  return `${Math.floor(minutes / 1440)} 天前`
}
