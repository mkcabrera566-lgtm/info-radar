import { useEffect, useState } from 'react'

export type ThemeMode = 'system' | 'light' | 'dark'
export type ReaderFontSize = 'sm' | 'md' | 'lg'
export type ReaderLineHeight = 'compact' | 'normal' | 'relaxed'
export type ReaderFontFamily = 'sans' | 'serif'

export interface ReaderPrefs {
  fontSize: ReaderFontSize
  lineHeight: ReaderLineHeight
  fontFamily: ReaderFontFamily
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  fontSize: 'md',
  lineHeight: 'normal',
  fontFamily: 'sans',
}

const THEME_KEY = 'info-radar-theme'
const READER_PREFS_KEY = 'info-radar-reader-prefs'

function readStoredTheme(): ThemeMode {
  try {
    const value = localStorage.getItem(THEME_KEY)
    if (value === 'light' || value === 'dark' || value === 'system') return value
  } catch {
    // ignore storage errors
  }
  return 'system'
}

function readStoredReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(READER_PREFS_KEY)
    if (!raw) return DEFAULT_READER_PREFS
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>
    return {
      fontSize:
        parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg'
          ? parsed.fontSize
          : DEFAULT_READER_PREFS.fontSize,
      lineHeight:
        parsed.lineHeight === 'compact' ||
        parsed.lineHeight === 'normal' ||
        parsed.lineHeight === 'relaxed'
          ? parsed.lineHeight
          : DEFAULT_READER_PREFS.lineHeight,
      fontFamily:
        parsed.fontFamily === 'sans' || parsed.fontFamily === 'serif'
          ? parsed.fontFamily
          : DEFAULT_READER_PREFS.fontFamily,
    }
  } catch {
    return DEFAULT_READER_PREFS
  }
}

function applyThemeClass(mode: ThemeMode) {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark)
  document.documentElement.classList.toggle('dark', isDark)
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light'
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', isDark ? '#0f1117' : '#f8fafd')
}

export function useThemePreference() {
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme)

  useEffect(() => {
    applyThemeClass(theme)
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      // ignore storage errors
    }
    if (theme !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyThemeClass('system')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [theme])

  return [theme, setTheme] as const
}

export function useReaderPrefs() {
  const [prefs, setPrefs] = useState<ReaderPrefs>(readStoredReaderPrefs)

  useEffect(() => {
    try {
      localStorage.setItem(READER_PREFS_KEY, JSON.stringify(prefs))
    } catch {
      // ignore storage errors
    }
  }, [prefs])

  const resetPrefs = () => setPrefs(DEFAULT_READER_PREFS)

  return { prefs, setPrefs, resetPrefs }
}

export const READER_FONT_SIZE_PX: Record<ReaderFontSize, string> = {
  sm: '14px',
  md: '15.5px',
  lg: '17px',
}

export const READER_LINE_HEIGHT_VAL: Record<ReaderLineHeight, string> = {
  compact: '1.65',
  normal: '1.85',
  relaxed: '2.05',
}

export const READER_FONT_FAMILY_VAL: Record<ReaderFontFamily, string> = {
  sans: '"Inter", "PingFang SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: '"Source Han Serif SC", "Noto Serif SC", "Songti SC", "STSong", Georgia, Cambria, serif',
}
