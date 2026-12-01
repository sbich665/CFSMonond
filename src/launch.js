import { readRuntime, safeWallpaperUrl } from './utils/config.js'
import { htmlLanguage, readLanguagePreference, resolveLanguage } from './utils/language.js'

const screen = document.getElementById('aqua-startup')
const title = document.getElementById('aqua-startup-title')
const retry = document.getElementById('aqua-startup-retry')
const message = document.getElementById('aqua-startup-error')
const startupCopy = {
  zh: ['正在打开监控面板', '监控面板未能载入', '重新载入'],
  'zh-TW': ['正在開啟監控面板', '監控面板無法載入', '重新載入'],
  en: ['Opening the monitor', 'Could not open the monitor', 'Reload'],
  ja: ['モニターを開いています', 'モニターを開けませんでした', '再読み込み'],
  id: ['Membuka pemantau', 'Pemantau gagal dibuka', 'Muat ulang'],
  fr: ['Ouverture du moniteur', 'Impossible d’ouvrir le moniteur', 'Recharger'],
  es: ['Abriendo el monitor', 'No se pudo abrir el monitor', 'Recargar']
}
let currentLanguage = resolveLanguage(readLanguagePreference())
function setLanguage(code) {
  currentLanguage = code
  document.documentElement.lang = htmlLanguage(code)
  title.textContent = startupCopy[code][screen.hasAttribute('data-failed') ? 1 : 0]
  retry.textContent = startupCopy[code][2]
}
setLanguage(currentLanguage)
screen.dataset.localized = ''
document.getElementById('aqua-startup-hint').hidden = true
retry.hidden = false
retry.addEventListener('click', () => window.location.reload())

try {
  const runtime = readRuntime()
  if (runtime.title && !document.title) document.title = runtime.title
  const background = safeWallpaperUrl(runtime.background)
  if (background) {
    document.body.style.setProperty('--aqua-custom-wallpaper', 'url(' + JSON.stringify(background) + ')')
  }
} catch {
  // Invalid runtime configuration is surfaced when mounting the application.
}

let returnView
function setLoading(visible, connection) {
  screen.toggleAttribute('data-connection', connection)
  if (visible === !screen.hidden) return
  if (visible) {
    returnView = { focus: document.activeElement, left: window.scrollX, top: window.scrollY }
    screen.hidden = false
    if (!document.querySelector('dialog:modal')) screen.focus({ preventScroll: true })
  } else {
    screen.hidden = true
    if (returnView) {
      if (returnView.focus?.isConnected) returnView.focus.focus({ preventScroll: true })
      window.scrollTo({ left: returnView.left, top: returnView.top, behavior: 'instant' })
      returnView = undefined
    }
  }
}

function showError(error) {
  setLoading(true, false)
  screen.dataset.failed = ''
  setLanguage(currentLanguage)
  message.textContent = error.message || String(error)
  message.hidden = false
}

import('./main.js').then(({ mount }) => mount({
  onLoadingChange: setLoading,
  onStartupError: showError,
  onStartupLanguage: setLanguage
})).catch(showError)
