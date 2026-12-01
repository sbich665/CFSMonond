import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { HOURS } from '../utils/api.js'
import { isPlainObject } from '../utils/config.js'
import { REALTIME_HOURS, mergeReadings, reportRows } from '../utils/detailTrends.js'
import {
  OFFLINE_AFTER_MS, epochMillis, isOnline, latestReportPatch, mergeSwitches, number, reportTimestamp
} from '../utils/metrics.js'
import { canRead, useMonitor } from './useMonitor.js'
import { createBatchBuffer, useClock, useConnections, usePageActivity } from './usePageActivity.js'

export function useServerDetail(props = {}, emit = () => {}) {
  const route = useRoute()
  const { sites, startup, login } = useMonitor()
  const id = String(route.params.id)
  const siteIndex = Number(route.query.site ?? 0)
  const site = Number.isInteger(siteIndex) ? sites[siteIndex] : undefined
  const overviewRow = computed(() => site?.list?.servers?.find(row => String(row.id) === id))

  const server = shallowRef(null)
  const serverTitle = computed(() => server.value?.name || overviewRow.value?.name || id)
  const history = shallowRef([])
  const liveRows = shallowRef([])
  const currentError = ref(site ? '' : 'loadError')
  const historyError = ref('')
  const fetchingHistory = ref(false)
  const range = ref(REALTIME_HOURS)
  const realtime = computed(() => range.value === REALTIME_HOURS)
  const chartPointLimit = 500

  const { states, timeoutSite, prepare, connect, disconnect, showSnapshot, refreshTimedOut, stayDisconnected } = useConnections()
  const socketState = computed(() => states.get(site?.index))
  const live = computed(() => ['live', 'limited'].includes(socketState.value))
  const { now, update: updateClock, stop: stopClock } = useClock(current => {
    const last = reportTimestamp(server.value)
    const offlineAt = last === null ? 0 : last + OFFLINE_AFTER_MS
    const boot = epochMillis(server.value?.boot_time)
    const uptimeMinute = boot !== null && current >= boot && live.value
      ? current + 60_000 - (current - boot) % 60_000 : Infinity
    return offlineAt > current ? Math.min(offlineAt, uptimeMinute) : Infinity
  })
  const canUseRange = computed(() => HOURS.filter(hours => hours <= 24 || site?.config?.authorization === true))
  const online = computed(() => server.value ? isOnline(server.value, now.value) : false)
  const switches = computed(() => mergeSwitches(site, server.value))
  const points = computed(() => {
    const livePoints = realtime.value ? liveRows.value : []
    const start = livePoints.length ? livePoints.at(-1).timestamp - REALTIME_HOURS * 3_600_000 : -Infinity
    return mergeReadings(history.value, livePoints, start, Infinity)
  })
  const gap = computed(() => {
    const configured = number(switches.value.long_history_points)
    const count = [60, 120, 180, 240].includes(configured) ? configured : 120
    return range.value <= 1 ? OFFLINE_AFTER_MS : Math.max(OFFLINE_AFTER_MS, range.value * 3_600_000 / count * 1.9)
  })

  let currentRequest
  let historyRequest
  let booted = false
  let closed = false

  const batch = createBatchBuffer(items => {
    const current = server.value
    if (!current) return
    let latest = current
    const rows = []
    for (const { update, messageTimestamp } of items) {
      const patch = latestReportPatch(latest, update, messageTimestamp)
      if (patch) latest = { ...latest, ...patch }
      rows.push(...reportRows(update, messageTimestamp))
    }
    server.value = latest
    liveRows.value = mergeReadings(liveRows.value, rows, Date.now() - REALTIME_HOURS * 3_600_000, Infinity).slice(-chartPointLimit)
    updateClock()
  }, { raw: true, limit: chartPointLimit })

  watch(live, updateClock)

  function receiveUpdates(updates, messageTimestamp) {
    if (closed || document.hidden || !Array.isArray(updates)) return
    for (const update of updates) {
      if (String(update?.serverId ?? '') === id) {
        batch.add(update, messageTimestamp, Boolean(server.value))
      }
    }
  }

  function mergeOverviewSnapshot() {
    const snapshot = overviewRow.value
    if (!snapshot || !server.value) return
    const rowTime = epochMillis(snapshot.sample_timestamp ?? snapshot.timestamp) ?? reportTimestamp(snapshot) ?? 0
    const detailTime = epochMillis(server.value.sample_timestamp ?? server.value.timestamp) ?? reportTimestamp(server.value) ?? 0
    if (rowTime > detailTime) server.value = { ...server.value, ...snapshot }
  }

  watch(() => site?.listInFlight, (value, previous) => {
    if (!props.shared || value || !previous || site.listError) return
    mergeOverviewSnapshot()
    receiveUpdates(site.list?.latestReportUpdates)
    updateClock()
  })

  function subscribe(userInitiated = false) {
    if (!site || !server.value || closed) return
    if (props.shared) {
      if (userInitiated) emit('resume-shared', site)
    } else {
      connect(site, id, [], receiveUpdates, userInitiated)
    }
  }

  async function loadCurrent(connectAfter = true) {
    if (!site || closed || document.hidden || currentRequest) return
    const request = new AbortController()
    currentRequest = request
    try {
      const result = await site.api.server(id, request.signal)
      if (!isPlainObject(result)) throw new Error('Invalid server response')
      if (closed) return
      if (!server.value || (reportTimestamp(result) ?? 0) >= (reportTimestamp(server.value) ?? 0)) server.value = result
      if (props.shared) mergeOverviewSnapshot()
      receiveUpdates(result.latestReportUpdates)
      batch.flush()
      updateClock()
      currentError.value = ''
      if (connectAfter) subscribe()
      if (!props.shared) showSnapshot()
    } catch (error) {
      if (!request.signal.aborted && !closed) {
        if (!props.shared) states.delete(site.index)
        currentError.value = error.message
        if (!startup.ready) startup.error = error
      }
    } finally {
      if (currentRequest === request) currentRequest = undefined
    }
  }

  async function resumeTimedOut() {
    if (await refreshTimedOut(site, () => loadCurrent(false))) subscribe()
  }

  async function loadHistory(hours) {
    if (!site || closed || !canUseRange.value.includes(hours)) return
    range.value = hours
    historyRequest?.abort()
    const request = new AbortController()
    historyRequest = request
    fetchingHistory.value = true
    historyError.value = ''
    try {
      const rows = await site.api.history(id, hours, request.signal)
      if (request.signal.aborted) return
      if (!Array.isArray(rows)) throw new Error('Invalid history response')
      history.value = rows.flatMap(row => {
        const timestamp = epochMillis(row?.timestamp)
        return timestamp === null ? [] : [{ ...row, timestamp }]
      })
    } catch (error) {
      if (!request.signal.aborted) {
        history.value = []
        historyError.value = error.message
      }
    } finally {
      if (historyRequest === request) {
        fetchingHistory.value = false
        historyRequest = undefined
      }
    }
  }

  function activate() {
    if (!site?.config) {
      currentError.value = site?.configError?.message || 'loadError'
      if (!startup.ready) startup.error = site?.configError || new Error(currentError.value)
      return
    }
    if (!canRead(site)) {
      login(site.base)
      return
    }
    if (!props.shared) prepare(site)
    void loadCurrent()
    if (!booted) {
      booted = true
      void loadHistory(REALTIME_HOURS)
    }
  }

  function suspend() {
    stopClock()
    batch.clear()
    if (!props.shared) disconnect()
  }

  usePageActivity({ start: activate, resume: () => props.shared ? updateClock() : activate(), suspend })
  onBeforeUnmount(() => {
    closed = true
    currentRequest?.abort()
    historyRequest?.abort()
  })

  return {
    sites, site, server, serverTitle, points, range, realtime, canUseRange, gap,
    currentError, historyError, fetchingHistory, socketState, timeoutSite,
    now, online, live, switches, receiveUpdates, subscribe, loadHistory, resumeTimedOut, stayDisconnected
  }
}
