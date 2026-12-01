import { getStorage } from './http.js'

export const LANGUAGES = [
  { code: 'zh', label: '简体中文', aliases: ['zh', 'cmn', 'yue', 'wuu'] },
  { code: 'zh-TW', label: '繁體中文', aliases: ['zh-tw', 'zh-hk', 'zh-mo', 'zh-hant'] },
  { code: 'en', label: 'English', aliases: ['en'] },
  { code: 'ja', label: '日本語', aliases: ['ja'] },
  { code: 'id', label: 'Indonesia', aliases: ['id', 'in'] },
  { code: 'fr', label: 'Français', aliases: ['fr'] },
  { code: 'es', label: 'Español', aliases: ['es'] }
]

const storageKey = 'language_preference'
const browserAliases = LANGUAGES.flatMap(({ code, aliases }) => aliases.map(alias => [alias, code]))
  .sort((left, right) => right[0].length - left[0].length)

export function normalizeLanguage(value) {
  const code = String(value ?? '').trim().toLowerCase()
  return code === 'auto' ? code : LANGUAGES.find(language => language.code.toLowerCase() === code)?.code
}

export function resolveLanguage(preference, configured, browser = typeof navigator === 'undefined'
  ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]) {
  const selected = normalizeLanguage(preference) ?? normalizeLanguage(configured) ?? 'auto'
  if (selected !== 'auto') return selected
  for (const value of browser) {
    const code = String(value).toLowerCase()
    const match = browserAliases.find(([alias]) => code === alias || code.startsWith(alias + '-'))
    if (match) return match[1]
  }
  return 'en'
}

export function readLanguagePreference() {
  try {
    return getStorage()?.getItem(storageKey)
  } catch {
    return undefined
  }
}

export function saveLanguagePreference(code) {
  try {
    getStorage()?.setItem(storageKey, code)
  } catch {
    // The current page still uses the selected language when storage is unavailable.
  }
}

export function clearLanguagePreference() {
  try {
    getStorage()?.removeItem(storageKey)
  } catch {
    saveLanguagePreference('')
  }
}

export function htmlLanguage(code) {
  return code === 'zh' ? 'zh-CN' : code
}
