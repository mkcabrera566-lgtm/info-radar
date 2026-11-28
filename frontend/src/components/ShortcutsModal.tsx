import { X } from 'lucide-react'
import { useDialogFocus } from './CommandPalette'

const groups = [
  { title: '全局导航', shortcuts: [['Ctrl K / Cmd K', '打开或关闭命令面板（输入框内也可用）'], ['?', '打开快捷键速查'], ['J / K', '下一条 / 上一条动态'], ['C', '打开 AI Copilot'], ['Esc', '关闭弹窗或返回列表 / 退出专注']] },
  { title: '精读操作', shortcuts: [['S', '收藏 / 取消收藏'], ['O', '打开原文'], ['X', '隐藏当前动态'], ['F', '提取全文 / 展开或收起全文'], ['Z', '进入 / 退出专注阅读']] },
]

export default function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const ref = useDialogFocus(onClose)
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 text-[#1f1f1f] shadow-2xl dark:bg-[#1b1f2b] dark:text-[#eceff4]">
        <div className="flex items-center justify-between"><h2 id="shortcuts-title" className="text-lg font-semibold">快捷键速查</h2><button type="button" aria-label="关闭快捷键速查" onClick={onClose} className="rounded p-1 hover:bg-gray-100 dark:hover:bg-gray-700"><X size={18} /></button></div>
        {groups.map(group => <section key={group.title} className="mt-5"><h3 className="mb-2 text-sm font-medium text-gray-500 dark:text-gray-400">{group.title}</h3><dl className="space-y-3">{group.shortcuts.map(([key, label]) => <div key={key} className="flex items-center justify-between gap-4 text-sm"><dt><kbd className="whitespace-nowrap rounded border border-gray-200 bg-gray-50 px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-800">{key}</kbd></dt><dd className="text-right">{label}</dd></div>)}</dl></section>)}
        <p className="mt-5 text-xs text-gray-500 dark:text-gray-400">单键快捷键在输入框中暂停，其他弹窗打开时也会暂停。</p>
      </div>
    </div>
  )
}
