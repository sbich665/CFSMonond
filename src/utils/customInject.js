import { safeWallpaperUrl } from './config.js'

const injectedSlots = new WeakMap()

export function firstNonEmpty(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

export function resolveWallpaper(config, runtime, isMobile = false, base) {
  const desktop = safeWallpaperUrl(config?.custom_bg, base) || safeWallpaperUrl(runtime?.background)
  const mobile = safeWallpaperUrl(config?.custom_bg_mobile, base) || desktop
  return (isMobile ? mobile : desktop) || ''
}

export function applyCustomWallpaper(config, runtime, isMobile = false, base) {
  if (typeof document === 'undefined' || !document.body) return ''
  const url = resolveWallpaper(config, runtime, isMobile, base)
  if (url) {
    document.body.style.setProperty('--aqua-custom-wallpaper', 'url(' + JSON.stringify(url) + ')')
  } else {
    document.body.style.removeProperty('--aqua-custom-wallpaper')
  }
  return url
}

export function safeFaviconUrl(value, base = typeof window !== 'undefined' ? window.location.href : undefined) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return ''
  if (/^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)(?:;charset=[^;,]+)?(?:;base64)?,/i.test(trimmed)) {
    return trimmed
  }
  try {
    const url = new URL(trimmed, base)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch {
    return ''
  }
}

export function applyFavicon(value, base) {
  if (typeof document === 'undefined' || !document.head) return ''
  const href = safeFaviconUrl(value, base)
  if (!href) return ''
  let link = document.head.querySelector('link[rel~="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  if (link.href !== href) link.href = href
  return href
}

function resolveAttrUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    return new URL(value.trim(), typeof window !== 'undefined' ? window.location.href : 'http://localhost/').href
  } catch {
    return value.trim()
  }
}

function isElementPresent(target, element) {
  const tag = element.tagName
  if (tag === 'SCRIPT') {
    const src = element.getAttribute('src')
    if (src !== null) {
      const resolved = resolveAttrUrl(src)
      return [...target.querySelectorAll('script[src]')].some(item => resolveAttrUrl(item.getAttribute('src')) === resolved)
    }
    const code = element.textContent.trim()
    if (!code) return true
    const type = (element.getAttribute('type') || '').trim()
    return [...target.querySelectorAll('script:not([src])')].some(item =>
      item.textContent.trim() === code && (item.getAttribute('type') || '').trim() === type)
  }
  if (tag === 'STYLE') {
    const css = element.textContent.trim()
    if (!css) return true
    return [...target.querySelectorAll('style')].some(item => item.textContent.trim() === css)
  }
  if (tag === 'LINK') {
    const rel = (element.getAttribute('rel') || '').trim().toLowerCase()
    const href = resolveAttrUrl(element.getAttribute('href'))
    return [...target.querySelectorAll('link')].some(item =>
      (item.getAttribute('rel') || '').trim().toLowerCase() === rel &&
      resolveAttrUrl(item.getAttribute('href')) === href)
  }
  if (tag === 'META') {
    for (const key of ['name', 'property', 'http-equiv']) {
      if (element.hasAttribute(key)) {
        const attrVal = element.getAttribute(key)
        const content = element.getAttribute('content') || ''
        return [...target.querySelectorAll(`meta[${key}]`)].some(item =>
          item.getAttribute(key) === attrVal && (item.getAttribute('content') || '') === content)
      }
    }
    if (element.hasAttribute('charset')) return Boolean(target.querySelector('meta[charset]'))
  }
  if (element.id && [...target.children].some(item => item.id === element.id)) return true
  const rawOuter = element.outerHTML
  return [...target.children].some(item =>
    item.tagName === tag && item.outerHTML.replace(/\sdata-cfsm-custom="[^"]*"/g, '') === rawOuter)
}

function cloneExecutableNode(node, doc) {
  if (node.nodeType === 1) {
    if (node.tagName === 'SCRIPT') {
      const script = doc.createElement('script')
      for (const { name, value } of node.attributes) script.setAttribute(name, value)
      script.async = node.hasAttribute('async')
      script.textContent = node.textContent
      return script
    }
    const copy = node.cloneNode(false)
    for (const child of node.childNodes) copy.appendChild(cloneExecutableNode(child, doc))
    return copy
  }
  return node.cloneNode(true)
}

export function injectHtmlSnippet(target, html, slot) {
  if (typeof document === 'undefined' || !target || typeof html !== 'string') return false
  const snippet = html.trim()
  if (!snippet) return false
  let slots = injectedSlots.get(target)
  if (!slots) {
    slots = new Set()
    injectedSlots.set(target, slots)
  }
  if (slots.has(slot)) return false
  slots.add(slot)

  const doc = target.ownerDocument || document
  const template = doc.createElement('template')
  template.innerHTML = snippet
  const fragment = doc.createDocumentFragment()
  for (const node of [...template.content.childNodes]) {
    if (node.nodeType === 3 && !node.textContent.trim()) continue
    if (node.nodeType === 1) {
      if (isElementPresent(target, node)) continue
      const executable = cloneExecutableNode(node, doc)
      executable.setAttribute('data-cfsm-custom', slot)
      fragment.appendChild(executable)
    } else if (node.nodeType === 3) {
      if (target.textContent?.includes(node.textContent.trim())) continue
      fragment.appendChild(node.cloneNode(true))
    }
  }
  if (!fragment.childNodes.length) return false
  target.appendChild(fragment)
  return true
}

export function injectHeadHtml(html) {
  return typeof document !== 'undefined' ? injectHtmlSnippet(document.head, html, 'head') : false
}

export function injectFooterHtml(html) {
  return typeof document !== 'undefined' ? injectHtmlSnippet(document.body, html, 'body') : false
}

export function applyCustomizations(config, runtime, { isMobile = false, base } = {}) {
  applyCustomWallpaper(config, runtime, isMobile, base)
  if (!config) return
  applyFavicon(config.favicon, base)
  injectHeadHtml(config.custom_head)
  injectFooterHtml(firstNonEmpty(config.custom_script, config.custom_scripts, config.custom_footer))
}
