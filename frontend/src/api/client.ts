export type ItemSortBy = 'relevance' | 'latest'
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
  has_full_content: boolean; has_deep_analysis: boolean
  canonical_url: string; duplicate_count: number; related_sources: RelatedSource[]
  is_dismissed: boolean; muted_by: string[]
  id: number; source_id: number; source_name: string; source_type: SourceType; source_category: string; deep_analysis: string; full_content: string
  title: string; url: string; summary: string; score: number; tags: string[]
  published_at: string | null; fetched_at: string; is_read: boolean; is_starred: boolean
}
export interface DigestToday {
  date: string; since_utc: string; total_today: number; high_score_count: number; top_items: Item[]
}
export interface FetchRunResult {
  status: 'completed' | 'already_running'; sources_processed: number; new_items: number
  errors: Array<{ source_id: number; error: string }>
}
export interface ItemQuery {
  include_content?: boolean
  dedup?: boolean
  sort_by?: ItemSortBy; tag?: string
  noise_mode?: NoiseMode
  category?: string; source_id?: number; min_score?: number; is_read?: boolean; is_starred?: boolean
  since?: string; q?: string; limit?: number; offset?: number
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
export const api = {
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
  getItem: (id: number) => request<Item>(`/items/${id}`),
  updateItem: (id: number, body: { is_read?: boolean; is_starred?: boolean; is_dismissed?: boolean }) => request<Item>(`/items/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  extractItem: (id: number, force = false) => request<Item>(`/items/${id}/extract`, { method: 'POST', body: JSON.stringify({ force }) }),
  analyzeItem: (id: number, force = false) => request<Item>(`/items/${id}/analyze`, { method: 'POST', body: JSON.stringify({ force }) }),
  resummarize: (payload: { limit?: number; min_score?: number; category?: string } = {}) => request<{ updated: number; failed: number }>('/items/resummarize', { method: 'POST', body: JSON.stringify(payload) }),
  digest: () => request<DigestToday>('/digest/today'),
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
