import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, LoaderCircle, Sparkles } from 'lucide-react'
import { api, type CopilotScope, type CopilotMessage, type CopilotChatResponse, type CopilotReference, type Item, type Source } from '../api/client'
import { getErrorMessage } from './shared'
import MarkdownView from './MarkdownView'

type ChatEntry = CopilotMessage & { response?: CopilotChatResponse }
type ChatSession = { messages: ChatEntry[]; draft: string; busy: boolean; error: string }
const emptyChat = (): ChatSession => ({ messages: [], draft: '', busy: false, error: '' })
const ITEM_PROMPTS = ['提炼 3 个核心结论', '它解决了什么核心痛点？', '有哪些技术细节或局限性？', '对我有什么实际启发？']
const FEED_PROMPTS = ['盘点最值得关注的 Top 3 信号', '总结当前领域的核心趋势', '有哪些高潜力的开源项目或工具？', '对比近期高分情报的异同与关联']

export default function CopilotPanel({ item, sources, category, sourceId, scope, setScope, focusToken, visible, onReference, extracting, onExtract, onContextLoaded }: {
  item: Item | null; sources: Source[]; category?: string; sourceId?: number
  scope: CopilotScope; setScope: (scope: CopilotScope) => void; focusToken: number; visible: boolean
  extracting: boolean; onExtract: (item: Item) => Promise<void>; onContextLoaded: (itemId: number) => void
  onReference: (reference: CopilotReference) => void
}) {
  const [feedFilter, setFeedFilter] = useState('all')
  const [sessions, setSessions] = useState<Record<string, ChatSession>>({})
  const inFlight = useRef(new Set<string>())
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const currentSource = sources.find((source) => source.id === sourceId)
  const categories = Array.from(new Set(sources.map((source) => source.category)))

  useEffect(() => {
    setFeedFilter(sourceId ? `source:${sourceId}` : category ? `category:${category}` : 'all')
  }, [category, sourceId])

  useEffect(() => {
    if (!item && scope === 'item') setScope('feed')
  }, [item, scope, setScope])

  useEffect(() => {
    if (visible) inputRef.current?.focus()
  }, [focusToken, visible])

  const filter = feedFilter.startsWith('source:') && !currentSource ? 'all' : feedFilter
  const key = scope === 'item' ? `item-${item?.id ?? 'none'}` : `feed-${filter}`
  const session = sessions[key] ?? emptyChat()
  const disabled = session.busy || (scope === 'item' && !item)
  const updateSession = (sessionKey: string, update: (session: ChatSession) => ChatSession) =>
    setSessions((previous) => ({ ...previous, [sessionKey]: update(previous[sessionKey] ?? emptyChat()) }))

  useEffect(() => {
    if (visible) endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [session.messages.length, session.busy, key, visible])

  async function sendQuestion(value: string) {
    const question = value.trim()
    if (!question || question.length > 1000 || disabled || inFlight.current.has(key)) return
    inFlight.current.add(key)
    const history = session.messages.slice(-6).map(({ role, content }) => ({ role, content: content.slice(0, 4000) }))
    updateSession(key, (previous) => ({ ...previous, draft: '', busy: true, error: '', messages: [...previous.messages, { role: 'user', content: question }] }))
    try {
      const response = await api.copilotChat({
        scope, question, history,
        item_id: scope === 'item' ? item!.id : undefined,
        category: scope === 'feed' && filter.startsWith('category:') ? filter.slice(9) : undefined,
        source_id: scope === 'feed' && filter.startsWith('source:') ? Number(filter.slice(7)) : undefined,
      })
      if (scope === 'item' && item) onContextLoaded(item.id)
      updateSession(key, (previous) => ({ ...previous, messages: [...previous.messages, { role: 'assistant', content: response.answer, response }] }))
    } catch (error) {
      updateSession(key, (previous) => ({ ...previous, draft: question, error: getErrorMessage(error), messages: previous.messages.slice(0, -1) }))
    } finally {
      inFlight.current.delete(key)
      updateSession(key, (previous) => ({ ...previous, busy: false }))
    }
  }

  return <>
    <div className="shrink-0 border-b border-[#edf1f7] p-4 dark:border-[#242938]">
      <div className="flex items-center gap-2">
        {(['item', 'feed'] as const).map((value) => <button key={value} type="button"
          disabled={value === 'item' && !item} aria-pressed={scope === value} onClick={() => setScope(value)}
          className={`rounded-full px-3 py-2 text-[12px] font-medium disabled:opacity-40 ${scope === value ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#1d2d4a] dark:text-[#9ec5fe]' : 'bg-[#f0f4f9] hover:bg-[#d3e3fd] dark:bg-[#1e222e] dark:text-[#b5bcc9] dark:hover:bg-[#2a3144]'}`}>
          {value === 'item' ? '单篇伴读' : '情报综合'}
        </button>)}
        <button type="button" disabled={session.busy || !session.messages.length}
          onClick={() => updateSession(key, () => emptyChat())}
          className="ml-auto text-[12px] text-[#0b57d0] disabled:opacity-40 dark:text-[#8ab4f8]">清空对话</button>
      </div>
      {scope === 'item' ? <div className="mt-3 rounded-xl bg-[#f0f4f9] p-2 text-[12px] dark:bg-[#1e222e] dark:text-[#d8dee9]">
        <p className="truncate" title={item?.title}>{item?.title ?? '请先选择文章'}</p>
        {item?.full_content.trim() ? <span className="mt-2 inline-block rounded-full bg-[#e6f4ea] px-2 py-1 text-[#137333] dark:bg-[#132f1e] dark:text-[#6dd58c]">已载入全文</span> : item && <button type="button" disabled={extracting} onClick={() => void onExtract(item)} className="mt-2 rounded-full bg-[#d3e3fd] px-3 py-1 text-[#0b57d0] disabled:opacity-50 dark:bg-[#1d2d4a] dark:text-[#9ec5fe]">{extracting ? '抓取中…' : '抓取全文'}</button>}
      </div> :
        <select aria-label="Copilot 情报范围" value={filter} onChange={(event) => setFeedFilter(event.target.value)}
          className="mt-3 w-full rounded-full bg-[#f0f4f9] px-3 py-2 text-[12px] outline-[#0b57d0] dark:bg-[#1e222e] dark:text-[#eceff4]">
          <option value="all">全库情报</option>
          {categories.map((value) => <option key={value} value={`category:${value}`}>{value}</option>)}
          {currentSource && <option value={`source:${currentSource.id}`}>当前信源 · {currentSource.name}</option>}
        </select>}
    </div>
    <div className="pane-scroll min-h-0 flex-1 overflow-y-auto p-4">
      <div className="flex flex-wrap gap-2">
        {(scope === 'item' ? ITEM_PROMPTS : FEED_PROMPTS).map((prompt) => <button key={prompt} type="button" disabled={disabled}
          onClick={() => void sendQuestion(prompt)} className="rounded-full bg-[#f0f4f9] px-3 py-2 text-left text-[12px] text-[#444746] transition-colors hover:bg-[#d3e3fd] disabled:opacity-40 dark:bg-[#1e222e] dark:text-[#b5bcc9] dark:hover:bg-[#2a3144]">{prompt}</button>)}
      </div>
      {!session.messages.length && <p className="my-6 text-[13px] leading-relaxed text-[#5f6368] dark:text-[#8f99ad]">向 Copilot 提问，梳理核心结论、趋势与情报之间的关联。</p>}
      <div role="log" aria-label="Copilot 对话" aria-live="polite" className="mt-4 flex flex-col gap-4">
        {session.messages.map((message, index) => <div key={index}
          className={message.role === 'user' ? 'ml-6 rounded-2xl bg-[#d3e3fd] p-4 text-[#041e49] dark:bg-[#1d2d4a] dark:text-[#e6f0ff]' : 'rounded-2xl border border-[#e3e7ed] bg-[#f8fafd] p-4 dark:border-[#262d3f] dark:bg-[#1a1f2c]'}>
          {message.role === 'assistant' && <div className="mb-2 flex items-center gap-2 text-[12px] font-medium text-[#0b57d0] dark:text-[#8ab4f8]">
            <Sparkles size={15} /> AI Copilot
            {message.response?.mode === 'fallback' && <span className="rounded-full bg-[#e3e7ed] px-2 py-0.5 text-[10px] text-[#444746] dark:bg-[#252b3b] dark:text-[#9aa4b8]">本地速览</span>}
          </div>}
          {message.role === 'assistant' ? (
            <MarkdownView content={message.content} compact />
          ) : (
            <p className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.7]">{message.content}</p>
          )}
          {!!message.response?.references.length && <div className="mt-3 flex flex-col gap-2">
            {message.response.references.map((reference, referenceIndex) => <button type="button" key={reference.id}
              onClick={() => onReference(reference)} className="rounded-xl bg-[#f0f4f9] px-3 py-2 text-left text-[12px] hover:bg-[#d3e3fd] dark:bg-[#222736] dark:text-[#d8dee9] dark:hover:bg-[#2c344a]">
              <span className="line-clamp-2">[{referenceIndex + 1}] {reference.title}</span>
              <span className="text-[11px] text-[#5f6368] dark:text-[#8f99ad]">{reference.source_name} · {reference.source_category} · {reference.score}/10</span>
            </button>)}
          </div>}
        </div>)}
        {session.busy && <div role="status" className="flex items-center gap-2 text-[12px] text-[#0b57d0] dark:text-[#8ab4f8]"><LoaderCircle size={16} className="spin" />正在整理情报…</div>}
      </div>
      <div ref={endRef} />
    </div>
    <form onSubmit={(event) => { event.preventDefault(); void sendQuestion(session.draft) }} className="shrink-0 border-t border-[#edf1f7] p-4 dark:border-[#242938]">
      {session.error && <p role="alert" className="mb-2 text-[12px] text-[#c5221f] dark:text-[#f28b82]">{session.error}</p>}
      <div className="flex items-end gap-2 rounded-3xl bg-[#f0f4f9] p-3 focus-within:ring-2 focus-within:ring-[#d3e3fd] dark:bg-[#1e222e] dark:focus-within:ring-[#2a3b5c]">
        <textarea ref={inputRef} aria-label="向 Copilot 提问" rows={2} maxLength={1000} value={session.draft}
          onChange={(event) => updateSession(key, (previous) => ({ ...previous, draft: event.target.value }))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault(); void sendQuestion(session.draft)
            }
          }} placeholder="输入问题… Enter 发送，Shift + Enter 换行"
          className="min-w-0 flex-1 resize-none bg-transparent text-[13px] outline-none placeholder-[#6c737f] dark:text-[#eceff4] dark:placeholder-[#7f889c]" />
        <button type="submit" disabled={disabled || !session.draft.trim()} aria-label="发送提问"
          className="rounded-full bg-[#0b57d0] p-2 text-white disabled:opacity-40 dark:bg-[#2563eb]">
          {session.busy ? <LoaderCircle size={18} className="spin" /> : <ArrowUpRight size={18} />}
        </button>
      </div>
    </form>
  </>
}
