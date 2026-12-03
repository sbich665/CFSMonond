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

export const SORT_ORDERS = ['default', 'trafficUsed', 'trafficPercent', 'upload', 'download', 'expiry']

function normalizeLineCount(value) {
  if (value === undefined || value === null || value === 'default' || value === 'auto' || value === '') {
    return 'default'
  }
  if (typeof value === 'boolean' || (typeof value === 'string' && value.trim() === '')) {
    return 'default'
  }
  const count = Number(value)
  return Number.isInteger(count) && count >= 0 && count <= 8 ? count : 'default'
}

export function normalizeThemeOptions(options) {
  const raw = isPlainObject(options) ? options : {}
  return {
    ...raw,
    sort_order: SORT_ORDERS.includes(raw.sort_order) ? raw.sort_order : 'default',
    three_net_panel_count: normalizeLineCount(raw.three_net_panel_count),
    show_admin_link: raw.show_admin_link !== false
  }
}

export function resolveProbeLimit(switches, themeOptionsValue) {
  if (switches?.show_three_net_details !== true) return 0
  const setting = themeOptionsValue?.three_net_panel_count
  if (setting === undefined || setting === null || setting === 'default' || setting === 'auto' || setting === '') {
    const rawBackend = switches?.three_net_panel_count
    if (rawBackend === undefined || rawBackend === null || rawBackend === '' || typeof rawBackend === 'boolean') return 8
    const backend = Number(rawBackend)
    return Number.isInteger(backend) && backend >= 0 && backend <= 8 ? backend : 8
  }
  const count = Number(setting)
  return Number.isInteger(count) && count >= 0 && count <= 8 ? count : 8
}
