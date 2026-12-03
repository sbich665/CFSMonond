import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { latestReportPatch } from '../utils/metrics.js'
import { ID_LIMIT, openLive } from '../utils/live.js'
import { useMonitor } from './useMonitor.js'

export const ReportClockKey = Symbol('report-clock')

export function useClock(nextDeadline) {
  const now = ref(Date.now())
  let timer

  function stop() {
    clearTimeout(timer)
    timer = undefined
  }

  function update() {
    stop()
    const current = Date.now()
    now.value = current
    if (document.hidden) return
    const midnight = new Date(current)
    midnight.setHours(24, 0, 0, 0)
    const candidate = nextDeadline?.(current)
    const target = candidate > current ? Math.min(candidate, midnight.getTime()) : midnight.getTime()
    timer = setTimeout(update, Math.max(0, target - current))
  }

  onBeforeUnmount(stop)
  return { now, update, stop }
}

export function usePageActivity({ start, resume, suspend }) {
  let started = false
  let wasVisible
  function visibility() {
    const visible = !document.hidden
    if (visible === wasVisible) return
    wasVisible = visible
    if (!visible) {
      suspend()
    } else if (started) {
      resume()
    } else {
      started = true
      start()
    }
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', visibility)
    visibility()
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', visibility)
    suspend()
  })
}

export function useConnections() {
  const { connectionStates: states, paused, sites, startup, timeoutReloads } = useMonitor()
  const timeoutSite = computed(() => timeoutReloads.size ? undefined : sites.find(site => states.get(site.index) === 'paused'))
  const stops = new Map()

  function prepare(site) {
    states.set(site.index, paused.get(site.index) || 'connecting')
  }

  function showSnapshot() {
    if (!document.hidden) startup.ready = true
  }

  function disconnect() {
    for (const stop of stops.values()) stop()
    stops.clear()
    states.clear()
    timeoutReloads.clear()
  }

  async function refreshTimedOut(site, refresh) {
    if (states.get(site.index) !== 'paused' || document.hidden) return false
    paused.delete(site.index)
    timeoutReloads.add(site.index)
    prepare(site)
    await refresh()
    return !document.hidden && timeoutReloads.has(site.index)
  }

  function connect(site, scope, ids, consume, userInitiated = false) {
    const key = site.index + ':' + scope
    if (document.hidden || stops.has(key)) return
    if (userInitiated) paused.delete(site.index)
    if (paused.has(site.index)) {
      states.set(site.index, paused.get(site.index))
      return
    }
    if (scope === 'all' && !ids.length) {
      states.set(site.index, 'idle')
      timeoutReloads.delete(site.index)
      return
    }
    const stop = openLive({
      base: site.base, scope, ids, jwt: site.api.jwt,
      timeoutMinutes: site.config?.frontend_ws_timeout_minutes,
      onBatch: consume,
      onStatus(state) {
        if (state === 'disconnected') stops.delete(key)
        states.set(site.index, state === 'live' && ids.length > ID_LIMIT ? 'limited' : state)
        if (state === 'live' || state === 'disconnected') timeoutReloads.delete(site.index)
      },
      onTimeout() {
        stops.delete(key)
        paused.set(site.index, 'paused')
        states.set(site.index, 'paused')
      }
    })
    stops.set(key, stop)
  }

  function stayDisconnected(site) {
    if (paused.get(site.index) !== 'paused') return
    paused.set(site.index, 'stopped')
    states.set(site.index, 'stopped')
  }

  return { states, timeoutSite, prepare, connect, disconnect, showSnapshot, refreshTimedOut, stayDisconnected }
}

export function createBatchBuffer(onFlush, { raw = false, limit = Infinity } = {}) {
  const pending = raw ? [] : new Map()
  let timer
  let lastFlushAt = -Infinity

  function flushNow() {
    clearTimeout(timer)
    timer = undefined
    const batch = raw ? pending.splice(0) : [...pending.values()]
    if (!raw) pending.clear()
    if (!batch.length) return
    lastFlushAt = performance.now()
    if (!document.hidden) onFlush(batch)
  }

  function schedule() {
    timer ??= setTimeout(flushNow, Math.max(0, 1000 - (performance.now() - lastFlushAt)))
  }

  function add(siteOrUpdate, rowOrTimestamp, updateOrReady = true, messageTimestamp, patchOptions) {
    if (raw) {
      if (!Array.isArray(siteOrUpdate?.samples)) return
      pending.push({ update: siteOrUpdate, messageTimestamp: rowOrTimestamp })
      if (Number.isFinite(limit) && pending.length > limit) pending.splice(0, pending.length - limit)
      if (updateOrReady) schedule()
      return
    }
    const site = siteOrUpdate
    const row = rowOrTimestamp
    const update = updateOrReady
    if (!Array.isArray(update?.samples)) return
    const key = site.index + ':' + row.id
    const current = pending.get(key)
    const baseRow = current ? { ...row, ...current.patch } : row
    const patch = latestReportPatch(baseRow, update, messageTimestamp, patchOptions)
    if (!patch) return
    if (current) {
      const received = Math.max(current.patch.report_timestamp, patch.report_timestamp)
      current.patch = patch.sample_timestamp >= current.patch.sample_timestamp
        ? { ...current.patch, ...patch }
        : { ...patch, ...current.patch }
      current.patch.report_timestamp = received
      current.patch.last_updated = received
    } else {
      pending.set(key, { site, id: String(row.id), patch })
    }
    schedule()
  }

  function clear() {
    clearTimeout(timer)
    timer = undefined
    if (raw) pending.length = 0
    else pending.clear()
  }

  return { add, flush: flushNow, clear }
}
