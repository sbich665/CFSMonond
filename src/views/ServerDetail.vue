<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useRoute } from 'vue-router'
import DetailSnapshot from '../components/DetailSnapshot.vue'
import FieldPanel from '../components/FieldPanel.vue'
import LiveStatus from '../components/LiveStatus.vue'
import LiveTimeoutDialog from '../components/LiveTimeoutDialog.vue'
import MetricsChart from '../components/MetricsChart.vue'
import { useMonitor, canRead } from '../composables/useMonitor.js'
import { useConnections, useClock, usePageActivity } from '../composables/usePageActivity.js'
import { HOURS } from '../utils/api.js'
import { adminUrl } from '../utils/config.js'
import { REALTIME_HOURS, mergeReadings, reportRows, trendSeries } from '../utils/detailTrends.js'
import { useLabels } from '../utils/i18n.js'
import {
  OFFLINE_AFTER_MS, PROBES, bytes, epochMillis, format, gpuDevices, isOnline, latestReportPatch,
  mergeSwitches, normalizeFlag, number, percent, probeName, quotaBytes, reportTimestamp,
  sampleMetrics, sampleTimestamp, timeLabel
} from '../utils/metrics.js'
import '../detail.css'

const props = defineProps({ shared: Boolean, visible: Boolean })
const emit = defineEmits(['close', 'resume-shared'])
defineExpose({ receiveUpdates })

const route = useRoute()
const { sites, startup, login, themeOptions } = useMonitor()
const { t, locale } = useLabels()
const id = String(route.params.id)
const siteIndex = Number(route.query.site ?? 0)
const site = Number.isInteger(siteIndex) ? sites[siteIndex] : undefined
const overviewRow = computed(() => site?.list?.servers.find(row => String(row.id) === id))
const dialog = useTemplateRef('dialog')
const fieldsOpen = ref(false)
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
const pendingReports = []
let currentRequest
let historyRequest
let liveTimer
let booted = false
let closed = false

watchPostEffect(() => {
  const target = dialog.value
  if (!target || target.open === props.visible) return
  if (props.visible) target.showModal()
  else target.close()
})

function closeOnEscape(event) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || !dialog.value?.open || timeoutSite.value) return
  event.preventDefault()
  emit('close')
}

function clockLabel(hours) {
  if (hours === REALTIME_HOURS) return t('tenMinutes')
  if (hours === 0.5) return t('thirtyMinutes')
  return hours >= 24 ? t('days', { days: hours / 24 }) : t('hours', { hours })
}

watch(live, updateClock)

function flushReports() {
  clearTimeout(liveTimer)
  liveTimer = undefined
  const current = server.value
  if (!current || document.hidden || !pendingReports.length) return
  let latest = current
  const rows = []
  for (const [update, stamp] of pendingReports.splice(0)) {
    const patch = latestReportPatch(latest, update, stamp)
    if (patch) latest = { ...latest, ...patch }
    rows.push(...reportRows(update, stamp))
  }
  server.value = latest
  liveRows.value = mergeReadings(liveRows.value, rows, Date.now() - REALTIME_HOURS * 3_600_000, Infinity).slice(-chartPointLimit)
  updateClock()
}

function receiveUpdates(updates, messageTimestamp) {
  if (closed || document.hidden || !Array.isArray(updates)) return
  for (const update of updates) {
    if (String(update?.serverId ?? '') === id) pendingReports.push([update, messageTimestamp])
  }
  if (pendingReports.length > chartPointLimit) pendingReports.splice(0, pendingReports.length - chartPointLimit)
  if (pendingReports.length && server.value) liveTimer ??= setTimeout(flushReports, 1000)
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
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid server response')
    if (closed) return
    if (!server.value || (reportTimestamp(result) ?? 0) >= (reportTimestamp(server.value) ?? 0)) server.value = result
    if (props.shared) mergeOverviewSnapshot()
    receiveUpdates(result.latestReportUpdates)
    flushReports()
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
  clearTimeout(liveTimer)
  liveTimer = undefined
  pendingReports.length = 0
  if (!props.shared) disconnect()
}

usePageActivity({ start: activate, resume: () => props.shared ? updateClock() : activate(), suspend })
onMounted(() => document.addEventListener('keydown', closeOnEscape))
onBeforeUnmount(() => {
  closed = true
  document.removeEventListener('keydown', closeOnEscape)
  dialog.value?.close()
  currentRequest?.abort()
  historyRequest?.abort()
})

const groups = {
  identity: ['id', 'name', 'server_group', 'region', 'tags', 'os', 'arch', 'kernel_version', 'boot_time', 'ip_v4', 'ip_v6', 'is_hidden', 'sort_order'],
  hardware: ['cpu', 'cpu_cores', 'cpu_info', 'load_avg', 'ram_total', 'ram_used', 'swap_total', 'swap_used', 'disk_total', 'disk_used', 'processes', 'tcp_conn', 'udp_conn'],
  network: ['interface', 'net_in_speed', 'net_out_speed', 'net_rx', 'net_tx', 'net_rx_monthly', 'net_tx_monthly', 'rx_correction', 'tx_correction'],
  billing: ['price', 'currency', 'billing_cycle', 'auto_renewal', 'expire_date', 'traffic_limit', 'traffic_calc_type', 'reset_day', 'traffic_alert_percent', 'traffic_alert_state', 'offline_notify_disabled'],
  probe: ['agent_version', 'collect_interval', 'report_interval', 'wss_report_interval', 'connection_mode', 'ping_mode', 'last_updated', 'timestamp', 'history_partition_id']
}
const handled = new Set([
  ...Object.values(groups).flat(), 'disk', 'gpu_info', 'latestReportUpdates', 'sysConfig',
  ...PROBES.flatMap(([id, target]) => ['ping_' + id, 'loss_' + id, target])
])
const capacities = new Set(['ram_total', 'ram_used', 'swap_total', 'swap_used', 'disk_total', 'disk_used'])
const traffic = new Set(['net_rx', 'net_tx', 'net_rx_monthly', 'net_tx_monthly', 'rx_correction', 'tx_correction'])

function fieldValue(key, value) {
  if (value === undefined || value === null) return '—'
  if (capacities.has(key)) return format(value, ' MB', locale.value)
  if (traffic.has(key)) return bytes(value, '', false, locale.value)
  if (['net_in_speed', 'net_out_speed', 'read_bps', 'write_bps'].includes(key)) return bytes(value, '/s', false, locale.value)
  if (['read_iops', 'write_iops'].includes(key)) return format(value, ' ops/s', locale.value)
  if (['cpu', 'util', 'traffic_alert_percent'].includes(key)) return format(value, '%', locale.value)
  if (key === 'await_ms') return format(value, ' ms', locale.value)
  if (key === 'traffic_limit') return bytes(quotaBytes(value), '', false, locale.value)
  if (key === 'price' && [0, -1].includes(number(value))) return t('free')
  if (['boot_time', 'last_updated', 'timestamp'].includes(key)) return timeLabel(value)
  if (key === 'arch') return format(value, '', locale.value)
  if (key === 'is_hidden') {
    const flag = normalizeFlag(value)
    return flag === null ? '—' : t(flag ? 'hidden' : 'shown')
  }
  if (['ip_v4', 'ip_v6'].includes(key)) {
    const flag = normalizeFlag(value)
    return flag === null ? '—' : t(flag ? 'reachable' : 'unreachable')
  }
  if (['auto_renewal', 'offline_notify_disabled'].includes(key)) {
    const flag = normalizeFlag(value)
    return flag === null ? '—' : t(flag ? 'enabled' : 'disabled')
  }
  if (key === 'billing_cycle' || key === 'traffic_calc_type') return t(value === 'total' ? 'combined' : value)
  if (['collect_interval', 'report_interval', 'wss_report_interval'].includes(key)) return format(value, ' s', locale.value)
  if (typeof value === 'object') return JSON.stringify(value)
  return format(value, '', locale.value)
}

const fieldSets = computed(() => {
  const data = server.value
  if (!data) return []
  const hiddenFields = new Set([
    ...(switches.value.show_tf === false ? [
      'net_rx', 'net_tx', 'net_rx_monthly', 'net_tx_monthly', 'rx_correction', 'tx_correction',
      'traffic_limit', 'traffic_calc_type', 'reset_day', 'traffic_alert_percent', 'traffic_alert_state'
    ] : []),
    ...(switches.value.show_price === false ? ['price', 'currency', 'billing_cycle'] : []),
    ...(switches.value.show_expire === false ? ['expire_date', 'auto_renewal'] : [])
  ])
  const result = Object.entries(groups).map(([name, keys]) => [name, keys
    .filter(key => !hiddenFields.has(key) && Object.hasOwn(data, key))
    .map(key => [key, t(key === 'arch' ? 'architecture' : key === 'ip_v4' ? 'ipv4Only' : key === 'ip_v6' ? 'ipv6Only' : key), fieldValue(key, data[key])])])
  if (data.sysConfig) result.find(([name]) => name === 'probe')[1].push(
    ...Object.entries(data.sysConfig).map(([key, value]) => ['sysConfig.' + key, t(key), fieldValue(key, value)])
  )
  const targets = PROBES.flatMap(probe => data[probe[1]] ? [[probe[1], probeName(probe, switches.value, locale.value), fieldValue(probe[1], data[probe[1]])]] : [])
  if (targets.length) result.push(['target', targets])
  if (data.disk && typeof data.disk === 'object') {
    result.push(['io', Object.entries(data.disk).map(([key, value]) => ['disk.' + key, t(key), fieldValue(key, value)])])
  }
  result.push(['fields', Object.entries(data).filter(([key]) => !handled.has(key))
    .map(([key, value]) => [key, t(key), fieldValue(key, value)])])
  return result
})

const charts = computed(() => {
  const current = server.value ?? {}
  const rows = points.value
  const line = (label, read, options) => trendSeries(label, read, rows, current, options)
  const field = (label, key, options) => line(t(label), row => row[key], options)
  const capacity = key => row => percent(number(row[key + '_used']), number(row[key + '_total']))
  const probeLines = prefix => PROBES.map(probe =>
    line(probeName(probe, switches.value, locale.value), row => row[prefix + probe[0]], { probe: true }))
  const ioLines = [
    ['read_bps'], ['write_bps'], ['read_iops', ' ops/s'], ['write_iops', ' ops/s'], ['await_ms', ' ms'], ['util', '%']
  ].map(([key, unit]) => line(t(key), row => row.disk?.[key], { axis: unit ? 'right' : undefined, unit }))
  const gpuByRow = new Map()
  const gpuNames = new Map()
  for (const row of [...rows, current]) {
    const devices = gpuDevices(row.gpu_info)
    if (!devices.length) continue
    gpuByRow.set(row, devices)
    for (const gpu of devices) gpuNames.set(gpu.key, gpu.label)
  }
  const list = [
    { key: 'cpu', title: t('cpuAndProcesses'), unit: '%', max: 100, rightInteger: true, series: [
      line('CPU', row => row.cpu), field('processCount', 'processes', { axis: 'right', unit: '' })
    ] },
    { key: 'memory', title: t('memory'), unit: '%', max: 100, series: [line(t('memory'), capacity('ram')), line(t('swap'), capacity('swap'))] },
    { key: 'network', title: t('speed'), unit: 'B/s', series: [field('up', 'net_out_speed'), field('down', 'net_in_speed')] },
    { key: 'io', title: t('io'), unit: 'B/s', optional: true, series: ioLines },
    { key: 'delay', title: t('delay'), unit: ' ms', series: probeLines('ping_') },
    { key: 'loss', title: t('loss'), unit: '%', max: 100, series: probeLines('loss_') },
    { key: 'connection', title: t('connectionCount'), integer: true, series: [field('tcp', 'tcp_conn'), field('udp', 'udp_conn')] },
    { key: 'load', title: t('load_avg'), optional: true, series: [1, 5, 15].map((minutes, index) =>
      line(t('minutes', { minutes }), row => String(row.load_avg ?? row.load ?? '').trim().split(/[\s,]+/)[index])) },
    { key: 'gpu', title: 'GPU', unit: '%', max: 100, optional: true, series: [...gpuNames].map(([key, label]) =>
      line(label, row => gpuByRow.get(row)?.find(gpu => gpu.key === key)?.info)) }
  ]
  return list.map(chart => ({ ...chart, series: chart.series.filter(line => line.current !== undefined || line.points.length) }))
    .filter(chart => !chart.optional || chart.series.length)
})
</script>

<template>
  <dialog ref="dialog" class="aqua-detail-window" aria-labelledby="aqua-detail-title" closedby="none" @cancel.prevent>
    <header class="aqua-detail-header">
      <button type="button" class="aqua-detail-close" autofocus :aria-label="t('closeDetails')" :title="t('closeDetails')" @click="emit('close')"></button>
      <h1 id="aqua-detail-title" :title="serverTitle">{{ serverTitle }}</h1>
    </header>
    <div class="aqua-detail-scroll">
      <slot />
      <LiveStatus v-if="!shared || visible" :state="socketState" :source="sites.length > 1 && site ? site.base : ''" @resume="subscribe(true)" />
      <p v-if="currentError" class="aqua-state" role="alert">{{ currentError === 'loadError' ? t('loadError') : t('loadError') + ' · ' + t(currentError) }}</p>
      <p v-else-if="!server" class="aqua-state" role="status">{{ t('loading') }}</p>
      <p v-if="site?.config && !canRead(site)" class="aqua-state">
        {{ t('loginRequired') }} <a v-if="themeOptions.show_admin_link" :href="adminUrl(site.base)">{{ t('admin') }}</a>
      </p>
      <template v-if="server">
        <DetailSnapshot :server="server" :online="online" :now="now" :live="live" :switches="switches" />
        <section class="aqua-detail-history" aria-labelledby="aqua-detail-history-title">
          <div class="aqua-detail-history-bar">
            <div class="aqua-detail-history-heading">
              <h2 id="aqua-detail-history-title" :title="t('history')">{{ t('history') }}</h2>
              <span v-if="!(live && online)" class="aqua-detail-last-report" :title="t('last_updated')">{{ t('last_updated') }}</span>
              <span v-else-if="realtime" class="aqua-status"><i class="aqua-lamp"></i>{{ t('live') }}</span>
            </div>
            <label class="aqua-range-label">
              <span :title="t('range')">{{ t('range') }}</span>
              <select class="aqua-button aqua-range" :value="range" @change="loadHistory(Number($event.target.value))">
                <option v-for="hours of canUseRange" :key="hours" :value="hours">{{ clockLabel(hours) }}</option>
              </select>
            </label>
          </div>
          <p v-if="fetchingHistory" class="aqua-state" role="status">{{ t('loading') }}</p>
          <p v-else-if="historyError" class="aqua-state" role="alert">{{ t('loadError') }} · {{ t(historyError) }}</p>
          <div v-else class="aqua-history-charts">
            <MetricsChart v-for="{ key, title, unit, max, integer, rightInteger, series } of charts" :key="key" :data-metric="key"
              :title="title" :unit="unit" :max="max" :integer="integer" :right-integer="rightInteger"
              :series="series" :hours="range" :gap="gap"
            />
          </div>
        </section>
        <details class="aqua-panel aqua-detail-fields" @toggle="fieldsOpen = $event.target.open">
          <summary :title="t('moreFields')">{{ t('moreFields') }}</summary>
          <div v-if="fieldsOpen" class="aqua-field-panels">
            <FieldPanel v-for="[name, rows] of fieldSets" :key="name" :title="t(name)" :rows="rows" />
            <section v-if="Array.isArray(server.latestReportUpdates) && server.latestReportUpdates.length" class="aqua-panel aqua-section aqua-wide">
              <h2 :title="t('reports')">{{ t('reports') }}</h2>
              <div v-for="(report, index) of server.latestReportUpdates" :key="index" class="aqua-report">
                <dl class="aqua-fields">
                  <div><dt :title="t('id')">{{ t('id') }}</dt><dd :title="report.serverId">{{ report.serverId }}</dd></div>
                  <div><dt :title="t('reportTs')">{{ t('reportTs') }}</dt><dd :title="timeLabel(report.reportTs)">{{ timeLabel(report.reportTs) }}</dd></div>
                  <div><dt :title="t('reportAge')">{{ t('reportAge') }}</dt><dd :title="format(report.reportAgeMs, ' ms', locale)">{{ format(report.reportAgeMs, ' ms', locale) }}</dd></div>
                </dl>
                <div v-if="Array.isArray(report.samples) && report.samples.length" class="aqua-sample-grid">
                  <div v-for="(sample, position) of report.samples" :key="position" class="aqua-sample aqua-panel">
                    <h3 :title="timeLabel(sampleTimestamp(sample, sampleMetrics(sample), report.reportTs))">{{ timeLabel(sampleTimestamp(sample, sampleMetrics(sample), report.reportTs)) }}</h3>
                    <dl class="aqua-fields">
                      <div v-for="(value, key) in sampleMetrics(sample) ?? {}" :key="key">
                        <dt :title="t(key)">{{ t(key) }}</dt><dd :title="fieldValue(key, value)">{{ fieldValue(key, value) }}</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </details>
      </template>
    </div>
  </dialog>
  <LiveTimeoutDialog v-if="!shared && timeoutSite && timeoutSite.index === site?.index" :minutes="Number(site.config.frontend_ws_timeout_minutes)"
    :source="sites.length > 1 && site ? site.base : ''"
    @resume="resumeTimedOut" @stay-disconnected="stayDisconnected(site)"
  />
</template>
