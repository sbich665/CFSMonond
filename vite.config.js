import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'
import { apiOrigin, isAllowedProtocolUrl, safeWallpaperUrl } from './src/utils/config.js'

const WILDCARD_HOST = /^\*\.(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i

function apiOrigins(value = '') {
  return [...new Set(
    value.split(',').map(item => item.trim()).filter(Boolean).map(apiOrigin)
  )]
}

function cspSources(value = '', { allowWs = false } = {}) {
  return [...new Set(
    value.split(/[\s,]+/).map(item => item.trim()).filter(Boolean).map(item => {
      const url = new URL(item)
      const wildcard = url.hostname.includes('*')
      if (!isAllowedProtocolUrl(url, allowWs) ||
          (wildcard && !WILDCARD_HOST.test(url.hostname)) ||
          url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
        throw new Error(`Invalid CSP source: ${item}`)
      }
      return url.origin
    })
  )]
}

function directive(name, values) {
  return [name, ...new Set(values)].join(' ')
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const api = apiOrigins(env.API_BASE)
  const extraApi = cspSources(env.CSP_API, { allowWs: true })
  const staticSources = cspSources(env.CSP_STATIC)
  const title = env.TITLE?.trim() || ''
  const rawBackground = env.BACKGROUND_IMAGE?.trim() || ''
  const background = rawBackground ? safeWallpaperUrl(rawBackground) : ''
  if (rawBackground && !background) {
    throw new Error('BACKGROUND_IMAGE must be a valid HTTPS URL (or HTTP on localhost) or relative path')
  }
  const backgroundOrigins = background && /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(background)
    ? [new URL(background).origin]
    : []

  const turnstile = 'https://challenges.cloudflare.com'
  const apiHttpSources = [...api, ...extraApi].filter(origin => origin.startsWith('http://') || origin.startsWith('https://'))
  const connectSources = [...new Set([
    ...api.flatMap(origin => [origin, origin.replace(/^http/, 'ws')]),
    ...extraApi.flatMap(origin => (
      origin.startsWith('ws://') || origin.startsWith('wss://')
        ? [origin]
        : [origin, origin.replace(/^http/, 'ws')]
    ))
  ])]
  const imageSources = [...new Set([...apiHttpSources, ...staticSources, ...backgroundOrigins])]

  const csp = [
    "default-src 'self'",
    directive('script-src', ["'self'", turnstile, ...staticSources]),
    directive('style-src', ["'self'", "'unsafe-inline'", ...staticSources]),
    directive('img-src', ["'self'", 'data:', ...imageSources]),
    directive('font-src', ["'self'", ...staticSources]),
    directive('media-src', ["'self'", ...staticSources]),
    directive('connect-src', ["'self'", turnstile, ...connectSources]),
    directive('frame-src', [turnstile]),
    "base-uri 'self'",
    "object-src 'none'"
  ].join('; ')

  return {
    base: './',
    publicDir: false,
    server: { host: '127.0.0.1' },
    plugins: [
      vue(),
      {
        name: 'cfsm-runtime-meta',
        transformIndexHtml() {
          const tags = []
          if (mode === 'github-pages') {
            tags.push({ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' })
          }
          if (title) tags.push({ tag: 'meta', attrs: { name: 'cfsm-title', content: title } })
          if (background) tags.push({ tag: 'meta', attrs: { name: 'cfsm-background', content: background } })
          if (api.length) tags.push({ tag: 'meta', attrs: { name: 'apiBase', content: api.join(',') } })
          return tags
        }
      }
    ],
    build: { sourcemap: false }
  }
})
