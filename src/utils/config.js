const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function meta(name) {
  return document.querySelector('meta[name="' + name + '"]')?.content?.trim() || ''
}

export function isAllowedProtocolUrl(url, allowWs = false) {
  const local = LOCAL_HOSTS.has(url.hostname)
  if (url.protocol === 'https:') return true
  if (url.protocol === 'http:' && local) return true
  if (allowWs && url.protocol === 'wss:') return true
  if (allowWs && url.protocol === 'ws:' && local) return true
  return false
}

export function apiOrigin(value) {
  const url = new URL(value)
  if (!isAllowedProtocolUrl(url) || url.hostname.includes('*') ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Invalid API origin')
  }
  return url.origin
}

export function safeWallpaperUrl(value, base) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return ''
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)
  try {
    if (hasScheme) {
      const url = new URL(trimmed)
      if (!isAllowedProtocolUrl(url) || url.hostname.includes('*') || url.username || url.password) return ''
      return url.href
    }
    if (/^[\\/]{2}/.test(trimmed) || trimmed.startsWith('/\\') || trimmed.startsWith('\\')) return ''
    const fallbackBase = 'https://relative.invalid'
    const baseUrl = base ?? (typeof window !== 'undefined' ? window.location.href : fallbackBase)
    const resolved = new URL(trimmed, baseUrl)
    if (baseUrl === fallbackBase) {
      return resolved.origin === fallbackBase ? trimmed : ''
    }
    if (!isAllowedProtocolUrl(resolved) && resolved.origin !== new URL(baseUrl).origin) return ''
    return resolved.href
  } catch {
    return ''
  }
}

export function readRuntime() {
  const values = meta('apiBase').split(',').map(value => value.trim()).filter(Boolean)
  return {
    bases: [...new Set((values.length ? values : [window.location.origin]).map(apiOrigin))],
    title: meta('cfsm-title') || document.title,
    background: safeWallpaperUrl(meta('cfsm-background'))
  }
}

export function adminUrl(base, pageOrigin = window.location.origin) {
  return (base === pageOrigin ? '' : base) + '/admin#/admin'
}

export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function normalizeThemeOptions(options) {
  const raw = isPlainObject(options) ? options : {}
  const count = Number(raw.three_net_panel_count ?? 3)
  return {
    ...raw,
    speed_order: raw.speed_order === 'download-first' ? 'download-first' : 'upload-first',
    three_net_panel_count: Number.isInteger(count) && count >= 0 && count <= 8 ? count : 3,
    show_admin_link: raw.show_admin_link !== false
  }
}
