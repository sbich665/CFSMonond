const screen = document.getElementById('aqua-startup')
const retry = document.getElementById('aqua-startup-retry')
const message = document.getElementById('aqua-startup-error')
document.documentElement.lang = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
document.getElementById('aqua-startup-hint').hidden = true
retry.hidden = false
retry.addEventListener('click', () => window.location.reload())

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
  for (const label of screen.querySelectorAll('[data-error]')) label.textContent = label.dataset.error
  message.textContent = error.message || String(error)
  message.hidden = false
}

import('./main.js').then(({ mount }) => mount({
  onLoadingChange: setLoading,
  onStartupError: showError
})).catch(showError)
