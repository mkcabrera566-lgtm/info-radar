import { useEffect, useRef, useState } from 'react'
import { Keyboard, LoaderCircle, Monitor, Moon, Radio, RefreshCw, Search, Sun, X } from 'lucide-react'
import { api, type DigestToday, type CopilotScope, type Item, type ItemQuery, type ItemSortBy, type MuteRule, type Source, type Topic, type FeedbackRule, type FeedbackRuleCreate } from './api/client'
import { VIEWS, type View, PAGE_SIZE, getErrorMessage } from './components/shared'
import { useReaderPrefs, useThemePreference, type ThemeMode } from './hooks/usePreferences'

import TopicModal from './components/TopicModal'
import SourceSidebar from './components/SourceSidebar'
import DailyBriefingView from './components/DailyBriefingView'
import FeedList from './components/FeedList'
import ReaderPane from './components/ReaderPane'
import FilterDrawer from './components/FilterDrawer'
import SourceModal from './components/SourceModal'
import SourceImportExportModal from './components/SourceImportExportModal'
import SourcePacksModal from './components/SourcePacksModal'
import CommandPalette, { type Command } from './components/CommandPalette'
import ShortcutsModal from './components/ShortcutsModal'
import ExportReportModal from './components/ExportReportModal'

export default function App() {
  const [topics, setTopics] = useState<Topic[]>([])
  const [topicId, setTopicId] = useState<number>()
  const [topicsRevision, setTopicsRevision] = useState(0)
  const [feedbackRevision, setFeedbackRevision] = useState(0)
  const [feedbackRules, setFeedbackRules] = useState<FeedbackRule[]>([])
  const [undoFeedback, setUndoFeedback] = useState<FeedbackRule[]>([])
  const [topicModalOpen, setTopicModalOpen] = useState(false)
  const [editingTopic, setEditingTopic] = useState<Topic | null>(null)
  const closeTopic = useRef(() => setTopicModalOpen(false)).current
  const refreshFeedback = () => { setFeedbackRevision(v => v + 1); setItemsRevision(v => v + 1) }
  const refreshTopics = () => { setTopicsRevision(v => v + 1); setItemsRevision(v => v + 1) }
  const createFeedback = (body: FeedbackRuleCreate) => runAction('feedback-create', async () => {
    const rule = await api.createFeedbackRule(body)
    setUndoFeedback(previous => [...previous, rule])
    refreshFeedback()
  })
  const revokeFeedback = (id: number) => runAction(`feedback-${id}`, async () => {
    await api.deleteFeedbackRule(id)
    setUndoFeedback(previous => previous.filter(rule => rule.id !== id))
    refreshFeedback()
  })
  const [filterOpen, setFilterOpen] = useState(false)
  const [muteRules, setMuteRules] = useState<MuteRule[]>([])
  const [undoItems, setUndoItems] = useState<Item[]>([])
  const listRequestVersion = useRef(0)
  const closeFilter = useRef(() => setFilterOpen(false)).current
  const [sources, setSources] = useState<Source[]>([])
  const [digest, setDigest] = useState<DigestToday | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [total, setTotal] = useState(0)
  const [view, setView] = useState<View>('briefing')
  const [category, setCategory] = useState<string>()
  const [sourceId, setSourceId] = useState<number>()
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null)
  const [activeItem, setActiveItem] = useState<Item | null>(null)
  const activeItemRef = useRef<Item | null>(null)
  const listScopeRef = useRef('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [sortBy, setSortBy] = useState<ItemSortBy>('relevance')
  const [dedup, setDedup] = useState(true)
  const [minScore, setMinScore] = useState(0)
  const [timeRange, setTimeRange] = useState<'all' | 'today' | 'week'>('all')
  const [tag, setTag] = useState<string>()
  const changeFilter = (change: () => void) => { change(); setPage(0) }
  const toggleTag = (value: string) => changeFilter(() => setTag(current => current?.trim().toLowerCase() === value.trim().toLowerCase() ? undefined : value))
  const resetFilters = () => changeFilter(() => { setMinScore(0); setTimeRange('all'); setTag(undefined) })
  const [itemsRevision, setItemsRevision] = useState(0)
  const [sourcesRevision, setSourcesRevision] = useState(0)
  const [digestRevision, setDigestRevision] = useState(0)
  const [rulesRevision, setRulesRevision] = useState(0)
  const detailCache = useRef(new Map<number, Partial<Item>>())
  const detailRequests = useRef(new Map<number, Promise<Item>>())
  const detailVersions = useRef(new Map<number, number>())
  const itemChangeVersion = useRef(0)
  const itemChanges = useRef(new Map<number, { version: number; fields: Partial<Item> }>())
  const pinnedReference = useRef<number | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [metaError, setMetaError] = useState('')
  const [fetching, setFetching] = useState(false)
  const [toast, setToast] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingSource, setEditingSource] = useState<Source | null>(null)
  const [sourceIoOpen, setSourceIoOpen] = useState(false)
  const [packsModalOpen, setPacksModalOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const readerLauncher = useRef<HTMLElement | null>(null)
  const closeDrawer = () => {
    setDrawerOpen(false)
    setFocusMode(false)
    readerLauncher.current?.focus()
  }
  const [pending, setPending] = useState<Set<string>>(new Set())
  const locks = useRef(new Set<string>())
  const [theme, setTheme] = useThemePreference()
  const { prefs: readerPrefs, setPrefs: setReaderPrefs, resetPrefs: resetReaderPrefs } = useReaderPrefs()
  const [focusMode, setFocusMode] = useState(false)
  const [expandedItemId, setExpandedItemId] = useState<number | null>(null)
  const [paneMode, setPaneMode] = useState<'reader' | 'copilot'>('reader')
  const [copilotScope, setCopilotScope] = useState<CopilotScope>('feed')
  const [copilotFocus, setCopilotFocus] = useState(0)

  const openCopilot = (scope?: CopilotScope) => {
    if (scope) setCopilotScope(scope)
    setPaneMode('copilot')
    setCopilotFocus((value) => value + 1)
  }

  const refreshItems = () => setItemsRevision(v => v + 1)
  const refreshContent = () => { refreshItems(); setDigestRevision(v => v + 1) }
  const refreshSources = () => { refreshContent(); setSourcesRevision(v => v + 1) }
  const refreshAll = () => { refreshSources(); setRulesRevision(v => v + 1) }

  function selectReader(item: Item | null) {
    if (!item) pinnedReference.current = null
    if (item) {
      const cached = detailCache.current.get(item.id)
      if (cached) item = {
        ...item,
        full_content: item.full_content || (item.has_full_content ? cached.full_content ?? '' : ''),
        deep_analysis: item.deep_analysis || (item.has_deep_analysis ? cached.deep_analysis ?? '' : ''),
        user_note: item.user_note || (item.has_note && item.note_updated_at === cached.note_updated_at ? cached.user_note ?? '' : ''),
      }
    }
    activeItemRef.current = item
    setActiveItem(item)
    setSelectedItemId(item?.id ?? null)
  }

  // Merge only changed fields so concurrent flag/extraction/analysis responses
  // cannot overwrite each other's newer data, including a pinned unread item.
  function patchItem(id: number, fields: Partial<Item>) {
    itemChanges.current.set(id, {
      version: ++itemChangeVersion.current,
      fields: { ...itemChanges.current.get(id)?.fields, ...fields },
    })
    setItems((previous) => previous.map((item) => item.id === id ? { ...item, ...fields } : item))
    setDigest((previous) => {
      if (!previous) return previous
      const patchList = (list: Item[]) => list.map((item) => item.id === id ? { ...item, ...fields } : item)
      return {
        ...previous,
        top_items: patchList(previous.top_items),
        fallback_items: patchList(previous.fallback_items),
      }
    })
    if (activeItemRef.current?.id === id) {
      selectReader({ ...activeItemRef.current, ...fields })
    }
  }

  const onItemUpdated = (item: Item, includeNote = false) => {
    detailVersions.current.set(item.id, (detailVersions.current.get(item.id) ?? 0) + 1)
    detailRequests.current.delete(item.id)
    const fields = {
      full_content: item.full_content, deep_analysis: item.deep_analysis,
      has_full_content: item.has_full_content, has_deep_analysis: item.has_deep_analysis,
      // Content requests may predate a note save; only detail hydration includes notes.
      ...(includeNote ? { user_note: item.user_note, note_updated_at: item.note_updated_at, has_note: item.has_note } : {}),
    }
    const cached = detailCache.current.get(item.id)
    detailCache.current.delete(item.id)
    detailCache.current.set(item.id, { ...cached, ...fields })
    if (detailCache.current.size > 32) detailCache.current.delete(detailCache.current.keys().next().value!)
    patchItem(item.id, fields)
  }

  useEffect(() => {
    const item = activeItem
    if (!item || !((item.has_full_content && !item.full_content) ||
      (item.has_deep_analysis && !item.deep_analysis) || (item.has_note && !item.user_note))) return
    let active = true
    const version = detailVersions.current.get(item.id) ?? 0
    let request = detailRequests.current.get(item.id)
    if (!request) {
      request = api.getItem(item.id)
      detailRequests.current.set(item.id, request)
      const clear = () => { if (detailRequests.current.get(item.id) === request) detailRequests.current.delete(item.id) }
      void request.then(clear, clear)
    }
    void request.then(detail => {
      if (mounted.current && version === (detailVersions.current.get(item.id) ?? 0)) onItemUpdated(detail, true)
    }).catch(e => { if (active) setToast(getErrorMessage(e)) })
    return () => { active = false }
  }, [activeItem?.id, activeItem?.has_full_content, activeItem?.has_deep_analysis,
    activeItem?.full_content, activeItem?.deep_analysis, activeItem?.has_note, activeItem?.user_note])

  async function onContextLoaded(itemId: number) {
    await runAction(`context-${itemId}`, async () => {
      onItemUpdated(await api.getItem(itemId))
    })
  }

  // 300ms search debounce
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  // Auto-hide toast
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 5000)
    return () => clearTimeout(timer)
  }, [toast])

  // Resource requests refresh independently.
  useEffect(() => {
    let active = true
    api.sources().then(value => { if (active) { setSources(value); setMetaError('') } })
      .catch(e => { if (active) setMetaError(getErrorMessage(e)) })
    return () => { active = false }
  }, [sourcesRevision])

  useEffect(() => {
    let active = true
    api.digest().then(value => { if (active) setDigest(value) })
      .catch(e => { if (active) setToast(getErrorMessage(e)) })
    return () => { active = false }
  }, [digestRevision])

  useEffect(() => {
    let active = true
    api.muteRules().then(value => { if (active) setMuteRules(value) })
      .catch(e => { if (active) setToast(getErrorMessage(e)) })
    return () => { active = false }
  }, [rulesRevision])

  useEffect(() => {
    let active = true
    api.topics().then(value => { if (active) setTopics(value) })
      .catch(e => { if (active) setToast(getErrorMessage(e)) })
    return () => { active = false }
  }, [topicsRevision])

  useEffect(() => {
    let active = true
    api.feedbackRules().then(value => { if (active) setFeedbackRules(value) })
      .catch(e => { if (active) setToast(getErrorMessage(e)) })
    return () => { active = false }
  }, [feedbackRevision])

  useEffect(() => {
    const current = activeItemRef.current
    if (!current) return
    let active = true
    void api.getItem(current.id, topicId).then(item => {
      if (active && activeItemRef.current?.id === current.id) {
        patchItem(item.id, { effective_score: item.effective_score, score_reasons: item.score_reasons })
      }
    }).catch(e => { if (active) setToast(getErrorMessage(e)) })
    return () => { active = false }
  }, [topicsRevision, feedbackRevision, topicId])

  const showBriefing =
    view === 'briefing' &&
    topicId === undefined &&
    sourceId === undefined &&
    !category &&
    !query &&
    !tag

  // Auto-select the top briefing item in the right reader when opening the briefing screen.
  useEffect(() => {
    if (!showBriefing || !digest) return
    const candidates = digest.top_items.length > 0 ? digest.top_items : digest.fallback_items
    const current = activeItemRef.current
    const matched = current ? candidates.find((item) => item.id === current.id) : undefined
    if (matched) {
      selectReader(matched)
    } else if (!current && candidates[0]) {
      selectReader(candidates[0])
    }
  }, [showBriefing, digest])

  function currentItemQuery(): ItemQuery {
    const params: ItemQuery = {
      topic_id: topicId, sort_by: sortBy, tag, dedup,
      min_score: view === 'today' ? Math.max(7, minScore) : minScore,
      source_id: sourceId, category, q: query || undefined,
      limit: PAGE_SIZE, offset: page * PAGE_SIZE,
    }
    const effectiveRange = view === 'today' ? 'today' : timeRange
    if (effectiveRange !== 'all') {
      const start = new Date()
      start.setHours(0, 0, 0, 0)
      if (effectiveRange === 'week') start.setDate(start.getDate() - 6)
      params.since = start.toISOString()
    }
    if (view === 'unread') params.is_read = false
    if (view === 'starred') params.is_starred = true
    return params
  }

  // Load items list
  useEffect(() => {
    if (showBriefing) {
      setLoading(false)
      return
    }
    const scope = JSON.stringify([view, topicId, category, sourceId, query, sortBy, minScore, timeRange, tag, dedup])
    if (listScopeRef.current !== scope) {
      listScopeRef.current = scope
      setDrawerOpen(false)
      selectReader(null)
      setItems([])
      setExpandedItemId(null)
    }
    const version = ++listRequestVersion.current
    const changesAtStart = itemChangeVersion.current
    const controller = new AbortController()
    const params = currentItemQuery()

    setLoading(true)
    setError('')
    api
      .items(params, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || version !== listRequestVersion.current) return
        // Preserve local updates completed after this list request began.
        const latestItems = result.items.map(item => {
          const change = itemChanges.current.get(item.id)
          return change && change.version > changesAtStart ? { ...item, ...change.fields } : item
        })
        for (const [id, change] of itemChanges.current) {
          if (change.version <= changesAtStart) itemChanges.current.delete(id)
        }
        setItems(latestItems)
        setTotal(result.total)
        const current = activeItemRef.current
        const latest = latestItems.find((item) => item.id === current?.id)
        const pinned = (view === 'unread' && current?.is_read) || pinnedReference.current === current?.id
        selectReader(latest ?? (pinned ? current : latestItems[0] ?? null))
        if (page > 0 && result.items.length === 0) setPage(0)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(getErrorMessage(e))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [showBriefing, view, topicId, sourceId, category, query, page, itemsRevision, sortBy, minScore, timeRange, tag, dedup])

  const selectedItem = activeItem?.id === selectedItemId ? activeItem : null
  const briefingCandidates = digest
    ? (digest.top_items.length > 0 ? digest.top_items.slice(0, 10) : digest.fallback_items)
    : []
  const navItems = showBriefing ? briefingCandidates : items
  const navIndex = selectedItem ? navItems.findIndex((item) => item.id === selectedItem.id) : -1

  useEffect(() => {
    if (!selectedItem && focusMode) setFocusMode(false)
  }, [selectedItem, focusMode])

  async function runAction(key: string, work: () => Promise<void>) {
    if (locks.current.has(key)) return
    locks.current.add(key)
    setPending(new Set(locks.current))
    try {
      await work()
    } catch (e) {
      setToast(getErrorMessage(e))
    } finally {
      locks.current.delete(key)
      setPending(new Set(locks.current))
    }
  }

  async function handleRunFetch() {
    if (fetching) return
    setFetching(true)
    try {
      const result = await api.runFetch()
      if (result.status === 'already_running') {
        setToast('抓取任务正在后台运行')
      } else {
        const errPart = result.errors.length
          ? `，${result.errors.length} 个源失败`
          : ''
        setToast(
          `抓取完成 · 处理 ${result.sources_processed} 个源，新增 ${result.new_items} 条${errPart}`,
        )
      }
      refreshAll()
    } catch (e) {
      setToast(getErrorMessage(e))
    } finally {
      setFetching(false)
    }
  }

  const handleUpdateItem = (
    item: Item,
    flags: { is_read?: boolean; is_starred?: boolean; is_dismissed?: boolean; user_note?: string },
  ) =>
    runAction(`item-${item.id}`, async () => {
      const updated = await api.updateItem(item.id, flags)
      if (flags.user_note !== undefined) {
        detailVersions.current.set(item.id, (detailVersions.current.get(item.id) ?? 0) + 1)
        detailRequests.current.delete(item.id)
        const note = { user_note: updated.user_note, note_updated_at: updated.note_updated_at, has_note: updated.has_note }
        detailCache.current.set(item.id, { ...detailCache.current.get(item.id), ...note })
        if (detailCache.current.size > 32) detailCache.current.delete(detailCache.current.keys().next().value!)
        patchItem(item.id, note)
      }
      patchItem(updated.id, {
        is_read: updated.is_read, is_starred: updated.is_starred,
        is_dismissed: updated.is_dismissed,
      })
      if (flags.is_dismissed === true) {
        listRequestVersion.current++
        setItems(previous => previous.filter(entry => entry.id !== item.id))
        if (activeItemRef.current?.id === item.id) { selectReader(null); setExpandedItemId(null) }
        setUndoItems(previous => [...previous.filter(entry => entry.id !== item.id), item])
      }
      if (flags.is_dismissed !== undefined) refreshContent()
      else if (showBriefing && flags.is_read !== undefined) setDigestRevision(v => v + 1)
      else if ((view === 'unread' && flags.is_read !== undefined) ||
        (view === 'starred' && flags.is_starred !== undefined)) refreshItems()
    })

  const onNoiseChanged = () => {
    listRequestVersion.current++
    selectReader(null); setExpandedItemId(null); refreshContent(); setRulesRevision(v => v + 1)
  }
  const onMuteTag = (tag: string) => runAction(`mute-${tag}`, async () => {
    await api.createMuteRule(tag)
    onNoiseChanged()
    setToast(`已屏蔽 #${tag}，后续标题或标签命中的内容将隐藏`)
  })

  const handleExtractItem = (item: Item, force = false) =>
    runAction(`extract-${item.id}`, async () => {
      const updated = await api.extractItem(item.id, force)
      onItemUpdated(updated)
      setToast('全文已载入')
    })

  const handleSelectItem = (item: Item) => {
    if (!drawerOpen) readerLauncher.current = document.activeElement as HTMLElement | null
    setDrawerOpen(window.matchMedia('(max-width: 1023px)').matches)
    pinnedReference.current = items.some(entry => entry.id === item.id) ? null : item.id
    if (item.full_content || item.deep_analysis) onItemUpdated(item)
    selectReader(item)
    if (!item.is_read) {
      void handleUpdateItem(item, { is_read: true })
    }
  }

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setToast('原文链接已复制')
    } catch {
      setToast('复制失败，请手动复制')
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (exportOpen) return
      if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        if (!event.repeat) {
          setShortcutsOpen(false)
          setPaletteOpen(open => !open)
        }
        return
      }
      if (paletteOpen || shortcutsOpen) return
      if (event.isComposing) return
      if (topicModalOpen || modalOpen || sourceIoOpen || packsModalOpen || filterOpen || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      const target = event.target as HTMLElement | null
      if (event.key === 'Escape' && drawerOpen) { event.preventDefault(); closeDrawer(); return }
      if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')) return
      if (event.key === '?' && !document.querySelector('[role="dialog"], [aria-modal="true"]')) { event.preventDefault(); setShortcutsOpen(true); return }
      if (event.key === 'Escape' && focusMode) { event.preventDefault(); setFocusMode(false); return }
      if (event.key.toLowerCase() === 'z' && selectedItem) {
        event.preventDefault()
        setDrawerOpen(false)
        setPaneMode('reader')
        setFocusMode((v) => !v)
        return
      }
      if (event.key.toLowerCase() === 'x' && selectedItem) { event.preventDefault(); void handleUpdateItem(selectedItem, { is_dismissed: true }); return }
      if (event.key.toLowerCase() === 'c') { event.preventDefault(); openCopilot(); return }
      if (event.key.toLowerCase() === 'f' && selectedItem) {
        event.preventDefault(); setPaneMode('reader')
        if (selectedItem.full_content.trim()) setExpandedItemId((id) => id === selectedItem.id ? null : selectedItem.id)
        else void handleExtractItem(selectedItem)
        return
      }
      if (event.key.toLowerCase() === 'j' && navIndex >= 0 && navIndex < navItems.length - 1) handleSelectItem(navItems[navIndex + 1])
      if (event.key.toLowerCase() === 'k' && navIndex > 0) handleSelectItem(navItems[navIndex - 1])
      if (event.key.toLowerCase() === 's' && selectedItem) { event.preventDefault(); void handleUpdateItem(selectedItem, { is_starred: !selectedItem.is_starred }) }
      if (event.key.toLowerCase() === 'o' && selectedItem && /^https?:\/\//i.test(selectedItem.url)) window.open(selectedItem.url, '_blank', 'noopener,noreferrer')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const activeViewName = VIEWS.find((v) => v.id === view)!.name
  const activeSource = sources.find((s) => s.id === sourceId)
  const enabledCount = sources.filter((s) => s.enabled).length

  const handleMarkAllRead = async () => {
    if (locks.current.has('mark-read') || total === 0) return
    if (total > 30 && !window.confirm('将当前筛选范围下的全部未读动态标为已读？')) return
    const params = currentItemQuery()
    const visibleItems = [...items]
    await runAction('mark-read', async () => {
      let updated = 0
      try {
        if (params.is_starred) {
          // Snapshot the starred scope before writing; the batch contract has
          // no is_starred field and pages must not shift during collection.
          const ids: number[] = []
          let offset = 0
          while (true) {
            const result = await api.items({ ...params, dedup: false, limit: 200, offset })
            ids.push(...result.items.filter(item => !item.is_read && !item.is_dismissed && item.muted_by.length === 0).map(item => item.id))
            offset += result.items.length
            if (!result.items.length || offset >= result.total) break
          }
          for (let start = 0; start < ids.length; start += 200) {
            const batch = ids.slice(start, start + 200)
            updated += (await api.markItemsRead({ item_ids: batch })).updated
            batch.forEach(id => patchItem(id, { is_read: true }))
          }
        } else {
          const { source_id, category, topic_id, tag, min_score, since, q } = params
          updated = (await api.markItemsRead({ source_id, category, topic_id, tag, min_score, since, q })).updated
          visibleItems.forEach(item => patchItem(item.id, { is_read: true }))
        }
        setToast(updated ? `已将 ${updated} 条动态标为已读` : '当前范围已无未读动态')
      } finally {
        refreshContent()
      }
    })
  }

  const navigate = (next: View = 'all', filter?: { topic?: number; category?: string; source?: number }) => {
    setFocusMode(false); setDrawerOpen(false); setView(next)
    setTopicId(filter?.topic); setCategory(filter?.category); setSourceId(filter?.source)
    setSearch(''); setQuery(''); setTag(undefined); setMinScore(0); setTimeRange('all'); setPage(0)
  }
  const commands: Command[] = [
    { id: 'export-markdown', group: '快捷动作', label: '导出 Markdown 研报', keywords: 'export markdown notes report', run: () => setExportOpen(true) },
    ...VIEWS.map((entry, index) => ({ id: `view-${entry.id}`, group: '视图导航', label: entry.name,
      keywords: ['briefing daily today', 'all feed', 'today highlights', 'unread', 'starred favorites'][index], run: () => navigate(entry.id) })),
    { id: 'fetch', group: '快捷动作', label: '立即抓取最新信号', keywords: 'fetch refresh sync', run: () => { void handleRunFetch() } },
    { id: 'packs', group: '快捷动作', label: '精选订阅源包', keywords: 'source packs subscriptions', run: () => setPacksModalOpen(true) },
    { id: 'filters', group: '快捷动作', label: '过滤规则', keywords: 'filter mute rules', run: () => setFilterOpen(true) },
    { id: 'new-topic', group: '快捷动作', label: '新建研究专题', keywords: 'new research topic', run: () => { setEditingTopic(null); setTopicModalOpen(true) } },
    { id: 'new-source', group: '快捷动作', label: '添加信息源', keywords: 'add source rss', run: () => { setEditingSource(null); setModalOpen(true) } },
    ...([['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']] as const).map(([mode, label]) => ({ id: `theme-${mode}`, group: '快捷动作', label: `切换${label}主题`, keywords: `theme ${mode}`, run: () => setTheme(mode) })),
    ...(selectedItem ? [{ id: 'focus', group: '快捷动作', label: '专注阅读模式', keywords: 'focus reading zen', run: () => { setDrawerOpen(false); setPaneMode('reader'); setFocusMode(value => !value) } }] : []),
    { id: 'shortcuts', group: '快捷动作', label: '快捷键速查', keywords: 'keyboard shortcuts help', run: () => setShortcutsOpen(true) },
    ...topics.map(topic => ({ id: `topic-${topic.id}`, group: '研究专题', label: topic.name, keywords: `topic research ${topic.keywords.join(' ')}`, run: () => navigate('all', { topic: topic.id }) })),
    ...[...new Set(sources.map(source => source.category))].filter(Boolean).map(category => ({ id: `category-${category}`, group: '领域分类', label: category, keywords: 'category', run: () => navigate('all', { category }) })),
    ...sources.map(source => ({ id: `source-${source.id}`, group: '信息源', label: source.name, keywords: `source ${source.category} ${source.type}`, run: () => navigate('all', { source: source.id }) })),
  ]

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f8fafd] text-[#1f1f1f] transition-colors dark:bg-[#0f1117] dark:text-[#eceff4]">
      {/* Google Workspace Style Top Bar */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-2 px-3 sm:gap-4 sm:px-5">
        {/* Left Brand */}
        <a
          href="./"
          className="flex shrink-0 items-center gap-3 rounded-full py-1.5 transition-colors hover:bg-[#e9eef6]/60 sm:pr-3 lg:w-[228px] dark:hover:bg-[#1e222e]"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0b57d0] text-white shadow-xs dark:bg-[#2563eb]">
            <Radio size={19} />
          </div>
          <div className="hidden flex-col leading-tight lg:flex">
            <span className="text-[18px] font-medium tracking-[-0.02em] text-[#1f1f1f] dark:text-[#f3f6fc]">
              Info Radar
            </span>
            <span className="text-[11px] text-[#5f6368] dark:text-[#8f99ad]">个人信息雷达</span>
          </div>
        </a>

        {/* Center Google Pill Search Bar */}
        <div className="flex min-w-0 max-w-[560px] flex-1 items-center gap-2 rounded-full bg-[#e9eef6] px-3 py-2.5 text-[#444746] transition-all focus-within:bg-white focus-within:shadow-[0_1px_6px_rgba(32,33,36,0.18)] dark:bg-[#1b1f2b] dark:text-[#b5bcc9] dark:focus-within:bg-[#222736] dark:focus-within:ring-1 dark:focus-within:ring-[#3a435c]">
          <Search size={18} className="shrink-0 text-[#5f6368] dark:text-[#8f99ad]" />
          <input
            aria-label="搜索动态"
            className="min-w-0 w-full bg-transparent text-[14px] text-[#1f1f1f] placeholder-[#5f6368] outline-none dark:text-[#eceff4] dark:placeholder-[#7f889c]"
            placeholder="搜索标题、AI 摘要或关键词…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearch('')}
              className="flex h-6 w-6 items-center justify-center rounded-full text-[#5f6368] hover:bg-[#e3e7ed] dark:text-[#8f99ad] dark:hover:bg-[#2e3548]"
            >
              <X size={15} />
            </button>
          )}
          <button type="button" aria-label="打开命令面板" title="命令面板 (Ctrl+K / Cmd+K)" onClick={() => setPaletteOpen(true)} className="shrink-0 rounded border border-[#c9d0dd] px-1.5 py-0.5 text-[11px] hover:bg-white/60 dark:border-[#414a60] dark:hover:bg-[#2b3142]">Ctrl K</button>
        </div>

        {/* Right Primary Actions */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button type="button" aria-label="快捷键速查" title="快捷键速查 (?)" onClick={() => setShortcutsOpen(true)} className="rounded-full p-2 text-[#5f6368] hover:bg-[#e9eef6] dark:text-[#b5bcc9] dark:hover:bg-[#2b3142]"><Keyboard size={18} /></button>
          {/* Theme Mode Segmented Control */}
          <div
            role="group"
            aria-label="主题模式"
            className="hidden items-center rounded-full bg-[#e9eef6] p-0.5 sm:inline-flex dark:bg-[#1b1f2b]"
          >
            {([
              ['light', '浅色模式', Sun],
              ['dark', '深色模式', Moon],
              ['system', '跟随系统', Monitor],
            ] as const satisfies ReadonlyArray<readonly [ThemeMode, string, typeof Sun]>).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={theme === mode}
                onClick={() => setTheme(mode)}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                  theme === mode
                    ? 'bg-white text-[#0b57d0] shadow-2xs dark:bg-[#2b3142] dark:text-[#9ec5fe]'
                    : 'text-[#5f6368] hover:text-[#181a1f] dark:text-[#8f99ad] dark:hover:text-[#eceff4]'
                }`}
              >
                <Icon size={14} />
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setFilterOpen(true)}
            className="hidden rounded-full bg-[#e9eef6] px-3.5 py-2 text-[13px] text-[#1f1f1f] transition-colors hover:bg-[#dfe6f2] md:block dark:bg-[#1b1f2b] dark:text-[#d8dee9] dark:hover:bg-[#242938]"
          >
            过滤规则
            {muteRules.length > 0 && (
              <span className="ml-1.5 rounded-full bg-[#d3e3fd] px-2 text-[11.5px] font-medium text-[#0842a0] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">
                {muteRules.length}
              </span>
            )}
          </button>
          {digest && (
            <button
              type="button"
              onClick={() => {
                setFocusMode(false)
                setView('briefing')
                setTopicId(undefined)
                setSourceId(undefined)
                setCategory(undefined)
                setSearch('')
                setTag(undefined)
                setPage(0)
              }}
              title="回到今日情报简报"
              className="hidden items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[12px] text-[#444746] ring-1 ring-[#e3e7ed] transition-colors hover:bg-[#f0f5ff] hover:ring-[#c2d7fa] dark:bg-[#161922] dark:text-[#b5bcc9] dark:ring-[#272c3a] dark:hover:bg-[#1e2433] xl:flex"
            >
              <span className="text-[#5f6368] dark:text-[#8f99ad]">{digest.date}</span>
              <span className="text-[#dadce0] dark:text-[#343b4e]">|</span>
              <span>
                今日 <strong className="font-semibold text-[#1f1f1f] dark:text-[#f3f6fc]">{digest.total_today}</strong>
              </span>
              <span className="text-[#dadce0] dark:text-[#343b4e]">·</span>
              <span className="text-[#137333] dark:text-[#6dd58c]">
                精选 <strong className="font-semibold">{digest.high_score_count}</strong>
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={fetching}
            onClick={handleRunFetch}
            aria-label={fetching ? '正在抓取' : '立即抓取'}
            className="inline-flex h-9.5 items-center gap-2 rounded-full bg-[#0b57d0] px-3 text-[13px] font-medium text-white shadow-xs transition-all hover:bg-[#0842a0] hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 sm:px-4.5 dark:bg-[#2563eb] dark:hover:bg-[#1d4ed8]"
          >
            {fetching ? (
              <LoaderCircle size={15} className="spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            <span className="hidden sm:inline">{fetching ? '正在抓取…' : '立即抓取'}</span>
          </button>
        </div>
      </header>

      {/* 3-Pane Workspace (or Centered Focus Mode) */}
      <div className="flex min-h-0 flex-1 gap-3 px-4 pb-4">
        {/* Pane 1: Left Navigation & Sources Rail */}
        {!focusMode && (
        <div className="hidden min-h-0 md:flex">
        <SourceSidebar
          onSourceDeleted={id => {
            refreshSources(); setFeedbackRevision(v => v + 1)
            setUndoFeedback(previous => previous.filter(rule => rule.scope !== 'source' || rule.scope_id !== id))
          }}
          topics={topics} topicId={topicId}
          onTopicSelect={id => changeFilter(() => setTopicId(id))}
          onTopicEdit={topic => { setEditingTopic(topic); setTopicModalOpen(true) }}
          onTopicDelete={topic => void runAction(`topic-${topic.id}`, async () => {
            await api.deleteTopic(topic.id)
            if (topicId === topic.id) setTopicId(undefined)
            refreshTopics(); setFeedbackRevision(v => v + 1)
            setUndoFeedback(previous => previous.filter(rule => rule.scope !== 'topic' || rule.scope_id !== topic.id))
          })}
          onEdit={source => { setEditingSource(source); setModalOpen(true) }}
          onImportExport={() => setSourceIoOpen(true)}
          onOpenPacks={() => setPacksModalOpen(true)}
          setToast={setToast}
          sources={sources}
          digest={digest}
          category={category}
          sourceId={sourceId}
          pending={pending}
          refresh={refreshSources}
          runAction={runAction}
          setPage={setPage}
          setCategory={setCategory}
          setSourceId={setSourceId}
          enabledCount={enabledCount}
          view={view}
          setView={setView}
          setModalOpen={open => { setEditingSource(null); setModalOpen(open) }}
        />
        </div>
        )}

        {/* Pane 2: Middle Daily Briefing or Feed Stream */}
        {!focusMode && (showBriefing ? (
          <DailyBriefingView
            digest={digest}
            selectedItem={selectedItem}
            fetching={fetching}
            pending={pending}
            enabledCount={enabledCount}
            onSelectItem={handleSelectItem}
            onUpdateItem={handleUpdateItem}
            onRunFetch={handleRunFetch}
            onOpenPacks={() => setPacksModalOpen(true)}
            onOpenCategory={(cat) => {
              setView('all')
              setCategory(cat)
              setSourceId(undefined)
              setTopicId(undefined)
              setPage(0)
            }}
            onOpenTag={(selectedTag) => {
              setView('all')
              setTag(selectedTag)
              setPage(0)
            }}
            onOpenAllFeed={() => {
              setView('all')
              setPage(0)
            }}
            onOpenTodayFeed={() => {
              setView('today')
              setPage(0)
            }}
            onAskCopilot={(item) => {
              handleSelectItem(item)
              openCopilot('item')
            }}
            setToast={setToast}
          />
        ) : (
          <FeedList
            onExport={() => setExportOpen(true)}
            onMarkAllRead={handleMarkAllRead} markingRead={pending.has('mark-read')} unreadView={view === 'unread'}
            topic={topics.find(topic => topic.id === topicId)} onClearTopic={() => changeFilter(() => setTopicId(undefined))}
            dedup={dedup} onDedupChange={() => changeFilter(() => setDedup(value => !value))}
            dedupDisabled={sourceId !== undefined || view === 'starred'}
            sortBy={sortBy} onSortChange={value => changeFilter(() => setSortBy(value))}
            minScore={minScore} onScoreChange={value => changeFilter(() => setMinScore(value))}
            timeRange={timeRange} onTimeChange={value => changeFilter(() => setTimeRange(value))}
            todayView={view === 'today'} tag={tag} onTagClick={toggleTag} onResetFilters={resetFilters}
            sources={sources}
            digest={digest}
            category={category}
            pending={pending}
            refresh={refreshContent}
            runAction={runAction}
            setPage={setPage}
            setCategory={setCategory}
            setSourceId={setSourceId}
            enabledCount={enabledCount}
            selectedItem={selectedItem}
            handleUpdateItem={handleUpdateItem}
            handleSelectItem={handleSelectItem}
            handleRunFetch={handleRunFetch}
            setToast={setToast}
            items={items}
            activeViewName={activeViewName}
            activeSource={activeSource}
            loading={loading}
            total={total}
            metaError={metaError}
            error={error}
            query={query}
            fetching={fetching}
            page={page}
          />
        ))}

        {/* Pane 3: Right Reader & AI Summary Panel */}
        <ReaderPane
          drawerOpen={drawerOpen && selectedItem !== null}
          onCloseDrawer={closeDrawer}
          readerPrefs={readerPrefs}
          onReaderPrefsChange={setReaderPrefs}
          onResetReaderPrefs={resetReaderPrefs}
          focusMode={focusMode}
          onToggleFocusMode={() => {
            setDrawerOpen(false)
            setPaneMode('reader')
            setFocusMode((v) => !v)
          }}
          hasPrev={navIndex > 0}
          hasNext={navIndex >= 0 && navIndex < navItems.length - 1}
          onNavigatePrev={() => {
            if (navIndex > 0) handleSelectItem(navItems[navIndex - 1])
          }}
          onNavigateNext={() => {
            if (navIndex >= 0 && navIndex < navItems.length - 1) handleSelectItem(navItems[navIndex + 1])
          }}
          topicId={topicId} onFeedback={createFeedback}
          tag={tag} onTagClick={toggleTag}
          onMuteTag={onMuteTag}
          sources={sources}
          digest={digest}
          category={category}
          sourceId={sourceId}
          pending={pending}
          runAction={runAction}
          enabledCount={enabledCount}
          selectedItem={selectedItem}
          handleUpdateItem={handleUpdateItem}
          handleSelectItem={handleSelectItem}
          items={items}
          expandedItemId={expandedItemId}
          paneMode={paneMode}
          setPaneMode={setPaneMode}
          openCopilot={openCopilot}
          handleExtractItem={handleExtractItem}
          copilotScope={copilotScope}
          setCopilotScope={setCopilotScope}
          copilotFocus={copilotFocus}
          handleCopyUrl={handleCopyUrl}
          setExpandedItemId={setExpandedItemId}
          onItemUpdated={onItemUpdated}
          onContextLoaded={onContextLoaded}
        />
      </div>

      {filterOpen && <FilterDrawer feedbackRules={feedbackRules} topics={topics} sources={sources} onRevokeFeedback={revokeFeedback} pending={pending} rules={muteRules} revision={rulesRevision} onClose={closeFilter} onChanged={onNoiseChanged} />}
      {undoItems.length > 0 && <div className="fixed bottom-20 left-1/2 z-[60] flex max-h-64 -translate-x-1/2 flex-col gap-2 overflow-y-auto" aria-live="polite">{undoItems.map(item => <div key={item.id} className="flex items-center gap-3 rounded-2xl bg-[#303134] px-5 py-3 text-sm text-white"><span className="max-w-64 truncate">已隐藏该内容：{item.title}</span><button disabled={pending.has(`item-${item.id}`)} className="text-[#a8c7fa]" onClick={() => void runAction(`item-${item.id}`, async () => { await api.updateItem(item.id, { is_dismissed: false }); setUndoItems(previous => previous.filter(entry => entry.id !== item.id)); refreshContent() })}>撤销</button><button aria-label="关闭隐藏提示" onClick={() => setUndoItems(previous => previous.filter(entry => entry.id !== item.id))}><X size={14} /></button></div>)}</div>}
      {undoFeedback.length > 0 && <div role="status" className="fixed bottom-36 left-1/2 z-[60] flex max-h-48 -translate-x-1/2 flex-col gap-2 overflow-y-auto">{undoFeedback.map(rule => <div key={rule.id} className="flex items-center gap-3 rounded-2xl bg-[#303134] px-5 py-3 text-sm text-white"><span>已{rule.sentiment === 'boost' ? '提权' : '降权'} {rule.target_type === 'source' ? sources.find(source => String(source.id) === rule.target_value)?.name ?? rule.target_value : rule.target_value}</span><button className="text-[#a8c7fa]" disabled={pending.has(`feedback-${rule.id}`)} onClick={() => void revokeFeedback(rule.id)}>撤销</button><button aria-label="关闭反馈提示" onClick={() => setUndoFeedback(previous => previous.filter(entry => entry.id !== rule.id))}><X size={14} /></button></div>)}</div>}
      {topicModalOpen && <TopicModal topic={editingTopic} sources={sources} onClose={closeTopic} onSaved={() => { closeTopic(); refreshTopics(); setToast('研究专题已保存') }} />}
      {paletteOpen && <CommandPalette commands={commands} onClose={() => setPaletteOpen(false)} />}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
      {exportOpen && <ExportReportModal topics={topics} initialTopicId={topicId}
        initialScope={topicId !== undefined ? 'topic' : view === 'today' || view === 'briefing' ? 'today' : 'starred'}
        onClose={() => setExportOpen(false)} />}
      {/* Material 3 Snackbar Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3 rounded-full bg-[#303134] px-5 py-2.5 text-[13px] text-white shadow-lg"
        >
          <span>{toast}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setToast('')}
            className="flex h-5 w-5 items-center justify-center rounded-full text-[#bdc1c6] hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {modalOpen && (
        <SourceModal
          source={editingSource}
          onClose={() => setModalOpen(false)}
          onCreated={() => {
            setModalOpen(false)
            refreshSources()
            setToast(editingSource ? '信息源已更新' : '信息源已添加')
          }}
        />
      )}
      {sourceIoOpen && <SourceImportExportModal onClose={() => setSourceIoOpen(false)} onImported={refreshSources} />}
      {packsModalOpen && (
        <SourcePacksModal
          onClose={() => setPacksModalOpen(false)}
          onInstalled={(message) => {
            refreshSources()
            setToast(message)
          }}
          onTriggerFetch={() => void handleRunFetch()}
        />
      )}
    </div>
  )
}
