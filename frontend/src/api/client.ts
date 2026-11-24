export type SourceType = 'rss' | 'github_releases' | 'hackernews' | 'github_trending'
export interface Source {
  id: number; name: string; category: string; type: SourceType; config: Record<string, unknown>; enabled: boolean
  last_fetched_at: string | null; last_error: string | null; created_at: string
}
export interface Item {
  id: number; source_id: number; source_name: string; source_type: SourceType; source_category: string; deep_analysis: string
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
  category?: string; source_id?: number; min_score?: number; is_read?: boolean; is_starred?: boolean
  since?: string; q?: string; limit?: number; offset?: number
}
export interface SourceCreate { category?: string; name: string; type: SourceType; config: Record<string, unknown>; enabled?: boolean }
const base = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api').replace(/\/$/, '')
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${base}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  if (!response.ok) throw new Error(`请求失败（${response.status}），请稍后重试`)
  return response.json() as Promise<T>
}
export const api = {
  sources: () => request<Source[]>('/sources'),
  createSource: (body: SourceCreate) => request<Source>('/sources', { method: 'POST', body: JSON.stringify(body) }),
  updateSource: (id: number, body: Partial<Omit<SourceCreate, 'type'>>) => request<Source>(`/sources/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSource: (id: number) => request<{ deleted: true }>(`/sources/${id}`, { method: 'DELETE' }),
  items: (query: ItemQuery, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    Object.entries(query).forEach(([key, value]) => { if (value !== undefined) params.set(key, String(value)) })
    return request<{ items: Item[]; total: number }>(`/items?${params}`, { signal })
  },
  updateItem: (id: number, body: { is_read?: boolean; is_starred?: boolean }) => request<Item>(`/items/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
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
