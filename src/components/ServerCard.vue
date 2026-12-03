<script setup>
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import DirectionIcon from './DirectionIcon.vue'
import OfflineSummary from './OfflineSummary.vue'
import ProbeMatrix from './ProbeMatrix.vue'
import { useMonitor } from '../composables/useMonitor.js'
import { resolveProbeLimit } from '../utils/config.js'
import { useLabels } from '../utils/i18n.js'
import {
  bootTrafficUsage, bytes, capacityLabel, capacityRows, epochMillis, expiryInfo, expiryText as formatExpiryText,
  fieldText, format, formatFee, hasIpVersion, isOnline, mergeSwitches, nonNegative, normalizeFlag, number,
  percent, percentLabel, probeRows, probeWindows, PROBES, reportTimestamp, shareByteUnits, timeLabel, uptimeDays
} from '../utils/metrics.js'
import { osIconUrl } from '../utils/osIcon.js'

const props = defineProps({
  row: { type: Object, required: true },
  site: { type: Object, required: true },
  now: { type: Number, required: true }
})
const { themeOptions, sites } = useMonitor()
const { t, locale, billingUnit } = useLabels()
const server = computed(() => props.row)
const lastReport = computed(() => reportTimestamp(server.value))
const online = computed(() => isOnline(server.value, props.now))
const switches = computed(() => mergeSwitches(props.site, server.value))
const showTraffic = computed(() => switches.value.show_tf !== false)
const architecture = computed(() => fieldText(server.value.arch))
const region = computed(() => fieldText(server.value.region))
const systemLocation = computed(() => [region.value, fieldText(server.value.os)].filter(Boolean).join(' · '))
const flagUrl = computed(() => {
  const code = region.value.toLowerCase()
  if (!/^[a-z]{2}$/.test(code) || code === 'xx') return ''
  // The default theme maps TW to the cn flag asset. Keep the reported region for the system row.
  return new URL('/flags/' + (code === 'tw' ? 'cn' : code) + '.svg', props.site.base).href
})
const failedFlag = ref('')
const group = computed(() => fieldText(server.value.server_group))
const tags = computed(() => fieldText(server.value.tags).split(',').map(tag => tag.trim()).filter(Boolean))
const agent = computed(() => fieldText(server.value.agent_version))
const ipVersions = computed(() => [4, 6].filter(version => hasIpVersion(server.value, version)))
const loadAverage = computed(() => fieldText(server.value.load_avg) || fieldText(server.value.load))
const kernelVersion = computed(() => fieldText(server.value.kernel_version))
const osIcon = computed(() => osIconUrl(server.value.os, props.site.base))
const failedOSIcon = ref('')
const route = computed(() => ({
  name: 'server', params: { id: String(server.value.id) },
  query: sites.length > 1 ? { site: String(props.site.index) } : undefined
}))
const metrics = computed(() => {
  const data = server.value
  const cores = number(data.cpu_cores)
  return [{
    key: 'cpu', label: 'CPU', percent: nonNegative(data.cpu, 100),
    capacity: cores > 0 ? format(cores, ' ' + t('cores'), locale.value) : ''
  }, ...capacityRows(data).filter(([key]) => key !== 'swap' && (key !== 'traffic' || showTraffic.value)).map(
    ([key, used, total, multiplier]) => {
      const current = nonNegative(used)
      const reading = key === 'traffic' ? trafficCapacity(current, total) : { capacity: capacityLabel(current, total, multiplier, locale.value) }
      const usage = percent(current, total)
      return { key, label: t(key), percent: key === 'traffic' || usage === null ? usage : Math.min(100, usage), ...reading }
    }
  )].filter(metric => metric.percent !== null || metric.capacity)
})
const connections = computed(() => [
  [t('processes'), 'processes'], [t('tcp'), 'tcp_conn'], [t('udp'), 'udp_conn']
].flatMap(([label, key]) => {
  const value = nonNegative(server.value[key])
  return value === null ? [] : [[label, format(value, '', locale.value)]]
}))
const boot = computed(() => {
  const value = server.value.boot_time
  const timestamp = epochMillis(value)
  return timestamp === null ? null : {
    label: timeLabel(value),
    iso: new Date(timestamp).toISOString(),
    days: uptimeDays(timestamp, online.value ? props.now : lastReport.value)
  }
})
const uptime = computed(() => boot.value?.days == null ? '' : t('days', { days: boot.value.days }))
const uptimeTitle = computed(() => t(online.value ? 'uptime' : 'uptimeAtLastReport'))
const directions = computed(() => {
  const data = server.value
  const total = value => showTraffic.value ? transferValue(value) : null
  const rates = [
    { key: 'up', active: online.value && (nonNegative(data.net_out_speed) ?? 0) > 0, speed: transferValue(data.net_out_speed, '/s'), total: total(data.net_tx_monthly) },
    { key: 'down', active: online.value && (nonNegative(data.net_in_speed) ?? 0) > 0, speed: transferValue(data.net_in_speed, '/s'), total: total(data.net_rx_monthly) }
  ].filter(direction => direction.speed || direction.total)
  return themeOptions.value.speed_order === 'download-first' ? rates.reverse() : rates
})
const hasNetwork = computed(() => Boolean(connections.value.length || boot.value || directions.value.length))
function liveProbeSnapshot(data, prefix, ts) {
  if (ts === null) return []
  const sample = {}
  let hasScalar = false
  for (const [id] of PROBES) {
    const value = data[prefix + id]
    if (value !== undefined && value !== false && value !== 'false') {
      sample[id] = value
      hasScalar = true
    }
  }
  return hasScalar ? [{ ts, ...sample }] : []
}

function mergeLiveProbeWindow(windowEntries, data, prefix, ts) {
  const existing = Array.isArray(windowEntries) ? windowEntries : []
  const snapshot = liveProbeSnapshot(data, prefix, ts)
  if (!existing.length) return snapshot
  if (!snapshot.length) return existing
  const lastEntry = existing.at(-1)
  const lastWindowTs = epochMillis(lastEntry?.ts ?? lastEntry?.timestamp) ?? 0
  if (ts < lastWindowTs) return existing
  if (ts === lastWindowTs) {
    return [...existing.slice(0, -1), { ...lastEntry, ...snapshot[0], ts }]
  }
  return [...existing, snapshot[0]]
}

const probeLimit = computed(() => resolveProbeLimit(switches.value, themeOptions.value))
const probeHistory = computed(() => {
  if (switches.value.show_three_net_details !== true) return null
  const ts = epochMillis(server.value.probe_timestamp) ?? lastReport.value ?? props.now
  const ping = mergeLiveProbeWindow(server.value.ping, server.value, 'ping_', ts)
  const loss = mergeLiveProbeWindow(server.value.loss, server.value, 'loss_', ts)
  return probeWindows(ping, loss, switches.value.latency_window)
})
const paths = computed(() => switches.value.show_three_net_details === true
  ? probeRows(server.value, switches.value, t('timeout'), locale.value, false, probeHistory.value)
    .slice(0, probeLimit.value)
  : [])
const expiry = computed(() => switches.value.show_expire !== false ? expiryInfo(server.value.expire_date, props.now) : null)
const expiryText = computed(() => formatExpiryText(expiry.value, t))
const fee = computed(() => formatFee(server.value, switches.value, t, billingUnit, locale.value))
const renewal = computed(() => {
  if (!expiry.value) return ''
  const flag = normalizeFlag(server.value.auto_renewal)
  return flag === null ? '' : t(flag ? 'renewOn' : 'renewOff')
})

function transferValue(value, suffix = '') {
  const reading = nonNegative(value)
  return reading === null ? null : bytes(reading, suffix, false, locale.value)
}

function trafficCapacity(current, limit) {
  const bootUsed = bootTrafficUsage(server.value)
  const resetDay = number(server.value.reset_day)
  const period = t(resetDay === 1 ? 'monthTraffic' : resetDay === 0 ? 'meteredTraffic' : 'billingPeriod')
  const reset = Number.isInteger(resetDay) && resetDay >= 1 && resetDay <= 31 ? t('cycleReset', { day: resetDay }) : ''
  const readings = [
    [t('bootTraffic'), bootUsed === null ? '' : bytes(bootUsed, '', false, locale.value)],
    [reset ? period + ' · ' + reset : period, current === null ? '' : bytes(current, '', false, locale.value)]
  ].filter(([, value]) => value)
  const limitValue = limit === null ? '∞' : bytes(limit, '', false, locale.value)
  const displayed = shareByteUnits([...readings.map(([, value]) => value), limitValue])
  const capacity = [displayed.slice(0, -1).join(' · '), displayed.at(-1)].filter(Boolean).join(' / ')
  const capacityTitle = [readings.map(([label, value]) => label + ' ' + value).join(' · '),
    t('traffic_limit') + ' ' + (limit === null ? t('unlimited') : limitValue)].filter(Boolean).join(' / ')
  return { capacity, capacityTitle }
}

function progress(value) {
  return (Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0) + '%'
}
</script>

<template>
  <article class="aqua-panel aqua-server" :class="{ 'is-offline': !online }">
    <header class="aqua-server-header">
      <h2>
        <RouterLink class="aqua-server-link" :to="route" :title="server.name || String(server.id)">
          <img v-if="flagUrl && flagUrl !== failedFlag" :key="flagUrl" :src="flagUrl"
            class="aqua-server-flag" alt="" width="24" height="18"
            loading="lazy" decoding="async" @error="failedFlag = $event.currentTarget.src"
          >
          <span v-else class="aqua-flag-fallback" aria-hidden="true">🏳️</span>
          <span class="aqua-server-name">{{ server.name || server.id }}</span>
        </RouterLink>
      </h2>
      <span class="aqua-status"><i class="aqua-lamp" :class="{ 'is-offline': !online }"></i>{{ t(online ? 'online' : 'offline') }}</span>
      <div v-if="ipVersions.length || loadAverage || kernelVersion || agent" class="aqua-server-tags">
        <span v-if="ipVersions.length" class="aqua-ip-tags">
          <span v-for="version of ipVersions" :key="version" class="aqua-label-badge aqua-ip-tag"
            :title="'IPv' + version + ' ' + t('reachable')">v{{ version }}</span>
        </span>
        <span v-if="loadAverage || kernelVersion" class="aqua-meta-center">
          <span v-if="loadAverage" class="aqua-meta-value" :title="t('load_avg') + ' · ' + loadAverage">{{ loadAverage }}</span>
          <span v-if="loadAverage && kernelVersion" class="aqua-meta-separator" aria-hidden="true">|</span>
          <span v-if="kernelVersion" class="aqua-meta-value" :title="t('kernel_version') + ' · ' + kernelVersion">{{ kernelVersion }}</span>
        </span>
        <span v-if="agent" class="aqua-label-badge aqua-agent" :title="t('agent_version') + ' · ' + agent">{{ agent }}</span>
      </div>
      <div v-if="architecture || systemLocation || tags.length || group" class="aqua-server-location">
        <span v-if="architecture" class="aqua-label-badge aqua-arch" :title="t('architecture') + ' ' + architecture">{{ architecture }}</span>
        <span v-if="systemLocation" class="aqua-system-reading aqua-meta-value" :title="systemLocation">{{ systemLocation }}</span>
        <div v-if="tags.length || group" class="aqua-node-labels" role="group" :aria-label="t(tags.length ? 'tags' : 'server_group')">
          <span v-for="(tag, index) of tags" :key="index" class="aqua-label-badge" :title="tag">{{ tag }}</span>
          <span v-if="group" class="aqua-label-badge" :title="t('server_group') + ' · ' + group">{{ group }}</span>
        </div>
      </div>
    </header>
    <div class="aqua-server-body">
      <div v-if="hasNetwork" class="aqua-server-network">
        <dl v-if="directions.length" class="aqua-transfer">
          <div v-for="direction of directions" :key="direction.key" class="aqua-transfer-direction" :data-direction="direction.key">
            <dt><DirectionIcon :direction="direction.key" :active="direction.active" /><span class="aqua-sr-only">{{ t(direction.key) }}</span></dt>
            <dd class="aqua-transfer-readings">
              <span v-if="direction.total" class="aqua-transfer-total">
                <span class="aqua-sr-only">{{ t('transfer') }} </span>
                <b class="aqua-truncate" :title="direction.total">{{ direction.total }}</b>
              </span>
              <span v-if="direction.total && direction.speed" class="aqua-transfer-separator" aria-hidden="true">·</span>
              <span v-if="direction.speed" class="aqua-transfer-speed">
                <span class="aqua-sr-only">{{ t('speed') }} </span>
                <b class="aqua-truncate" :title="direction.speed">{{ direction.speed }}</b>
              </span>
            </dd>
          </div>
        </dl>
        <dl v-if="connections.length || boot" class="aqua-server-connections">
          <div v-for="[label, value] of connections" :key="label" :title="label + ' ' + value">
            <dt>{{ label }}</dt><dd><b>{{ value }}</b></dd>
          </div>
          <div v-if="boot" class="aqua-server-boot" :title="t('boot') + ' · ' + boot.label">
            <dt class="aqua-sr-only">{{ t('boot') }}</dt>
            <dd>
              <time class="aqua-truncate" :datetime="boot.iso">{{ boot.label }}</time>
              <span v-if="uptime && metrics[0]?.key !== 'cpu'" class="aqua-uptime aqua-truncate" :title="uptimeTitle + ' · ' + uptime"
              ><span class="aqua-sr-only">{{ t('uptime') }} </span>{{ uptime }}</span>
            </dd>
          </div>
        </dl>
      </div>
      <div v-if="metrics.length" class="aqua-server-usage">
        <div v-for="metric of metrics" :key="metric.key" class="aqua-measure" :data-metric="metric.key">
          <span :title="metric.label">{{ metric.label }}</span>
          <span v-if="metric.percent !== null" class="aqua-track" aria-hidden="true"><i :style="{ width: progress(metric.percent) }"></i></span>
          <b v-if="metric.percent !== null" class="aqua-measure-value">{{ percentLabel(metric.percent, locale) }}</b>
          <span v-if="metric.capacity || (metric.key === 'cpu' && uptime)" class="aqua-measure-capacity aqua-truncate"
            :class="{ 'aqua-cpu-capacity': metric.key === 'cpu' }"
            :title="metric.capacityTitle || metric.capacity"
          >
            <span v-if="metric.key === 'cpu' && uptime" class="aqua-uptime aqua-truncate" :title="uptimeTitle + ' · ' + uptime"
            ><span class="aqua-sr-only">{{ t('uptime') }} </span>{{ uptime }}</span>
            <img v-if="metric.key === 'cpu' && osIcon && osIcon !== failedOSIcon" :key="osIcon" :src="osIcon"
              class="aqua-os-icon" :title="server.os" alt="" loading="lazy" decoding="async" @error="failedOSIcon = $event.currentTarget.src"
            >
            <span v-if="metric.key === 'cpu' && metric.capacity" class="aqua-truncate">{{ metric.capacity }}</span>
            <template v-else>{{ metric.capacity }}</template>
          </span>
        </div>
      </div>
      <OfflineSummary v-if="!online" :last-seen="lastReport" :fallback-now="now" />
      <ProbeMatrix v-else :rows="paths" />
      <footer v-if="expiry || fee" class="aqua-card-billing">
        <span v-if="expiry" class="aqua-expiry aqua-truncate" :title="t('expires') + ' ' + expiry.date + ' · ' + expiryText">
          <span>{{ t('expires') }} <time :datetime="expiry.date">{{ expiry.date }}</time></span>
          <span class="aqua-expiry-days" :class="{ 'aqua-timeout': expiry.days < 0 }">{{ expiryText }}</span>
        </span>
        <span v-if="fee" class="aqua-truncate" :title="fee"><span class="aqua-sr-only">{{ t('fee') }} </span><b>{{ fee }}</b></span>
        <span v-if="renewal" class="aqua-card-renewal aqua-truncate" :title="renewal">{{ renewal }}</span>
      </footer>
    </div>
  </article>
</template>
