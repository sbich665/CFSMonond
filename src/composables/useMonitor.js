import { computed, inject, reactive, shallowReactive, shallowRef } from 'vue'
import { createApi } from '../utils/api.js'
import { adminUrl, normalizeThemeOptions } from '../utils/config.js'
import { getStorage } from '../utils/http.js'
import { fieldText, latestReportPatch } from '../utils/metrics.js'
import { normalizeLanguage, readLanguagePreference, resolveLanguage, saveLanguagePreference } from '../utils/language.js'

export const MonitorKey = Symbol('monitor')

export function createMonitor(runtime) {
  const startup = shallowReactive({ ready: false, presented: false, error: null, redirecting: false })
  const connectionStates = shallowReactive(new Map())
  const timeoutReloads = shallowReactive(new Set())
  const showStartup = computed(() => !startup.ready || timeoutReloads.size > 0 ||
    (!startup.presented && [...connectionStates.values()].some(state =>
      state === 'connecting' || state === 'reconnecting' || state === 'disconnected')))
  const challenges = shallowRef([])
  const paused = new Map()
  const ratePeaks = shallowRef({ download: null, upload: null })
  const themeOptions = shallowRef(normalizeThemeOptions())
  const overviewFilters = reactive({ server_group: null, region: null, order: 'default' })
  const storedLanguage = normalizeLanguage(readLanguagePreference())
  const languagePreference = shallowRef(storedLanguage && storedLanguage !== 'auto' ? storedLanguage : '')

  function login(base) {
    if (startup.redirecting) return
    startup.redirecting = true
    window.location.assign(adminUrl(base))
  }

  function onChallenge(challenge) {
    return new Promise(resolve => {
      const pending = {
        ...challenge,
        async complete(token) {
          await challenge.verify(token)
          challenges.value = challenges.value.filter(item => item !== pending)
          resolve()
        }
      }
      challenges.value = [...challenges.value, pending]
    })
  }

  const sites = runtime.bases.map((base, index) => {
    const site = shallowReactive({
      base, index, config: null, configError: null, list: null, listError: null,
      listInFlight: null, initialList: null
    })
    site.api = createApi(base, {
      onChallenge,
      onUnauthorized() {
        if (site.config) site.config.authorization = false
        login(base)
      }
    })
    return site
  })
  const entries = computed(() => sites.flatMap(site => (site.list?.servers ?? []).map(row => ({ site, row }))))
  const locale = computed(() => resolveLanguage(languagePreference.value, sites[0]?.config?.default_language))
  const serverGroups = computed(() => [...new Set(entries.value.map(({ row }) => fieldText(row.server_group)))])
  const serverRegions = computed(() => [...new Set(entries.value.map(({ row }) => fieldText(row.region)).filter(Boolean))].sort())

  function setLanguage(value) {
    const code = normalizeLanguage(value)
    if (!code) return
    if (code === 'auto') {
      languagePreference.value = ''
      try {
        getStorage()?.removeItem('language_preference')
      } catch {
        saveLanguagePreference('')
      }
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('languageChanged', { detail: { lang: locale.value } }))
      }
      return
    }
    languagePreference.value = code
    saveLanguagePreference(code)
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('languageChanged', { detail: { lang: code } }))
    }
  }

  async function bootstrap() {
    await Promise.all(sites.map(async site => {
      try {
        const config = await site.api.getConfig()
        if (typeof config?.is_public !== 'boolean') throw new Error('Invalid site configuration')
        site.config = reactive(config)
      } catch (error) {
        site.configError = error
      }
    }))
    themeOptions.value = normalizeThemeOptions(sites[0]?.config?.theme_options)
  }

  function list(site, refresh = false) {
    if (site.listInFlight) return site.listInFlight
    if (!refresh && site.initialList) return site.initialList

    const request = site.api.servers().then(data => {
      if (!Array.isArray(data.servers)) throw new Error('Invalid server list')
      const latestReports = new Map((Array.isArray(data.latestReportUpdates) ? data.latestReportUpdates : [])
        .filter(update => update?.serverId != null).map(update => [String(update.serverId), update]))
      site.list = {
        ...data,
        servers: data.servers.map(row => {
          const patch = latestReportPatch(row, latestReports.get(String(row.id)))
          return patch ? { ...row, ...patch } : row
        })
      }
      site.listError = null
    }).catch(error => {
      site.listError = error
    }).finally(() => {
      site.listInFlight = null
    })
    site.listInFlight = request
    site.initialList ??= request
    return request
  }

  return {
    runtime, sites, startup, connectionStates, timeoutReloads, showStartup, entries, serverGroups, serverRegions,
    overviewFilters, challenges, paused, ratePeaks, themeOptions, languagePreference, locale, setLanguage, bootstrap, login, list
  }
}

export function useMonitor() {
  return inject(MonitorKey)
}

export function canRead(site) {
  return site?.config?.is_public === true || site?.config?.authorization === true
}
