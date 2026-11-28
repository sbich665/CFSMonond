const screen = document.getElementById('aqua-startup')
const retry = document.getElementById('aqua-startup-retry')
const message = document.getElementById('aqua-startup-error')
document.documentElement.lang = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
document.getElementById('aqua-startup-hint').hidden = true
retry.hidden = false
retry.addEventListener('click', () => window.location.reload())

function showError(error) {
  screen.dataset.failed = ''
  for (const label of screen.querySelectorAll('[data-error]')) label.textContent = label.dataset.error
  message.textContent = error.message || String(error)
  message.hidden = false
}

import('./main.js').then(({ mount }) => mount({
  onReady: () => { screen.hidden = true },
  onStartupError: showError
})).catch(showError)
