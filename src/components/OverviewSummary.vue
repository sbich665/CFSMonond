<script setup>
import { computed, shallowRef, watch } from 'vue'
import trafficSummaryIcon from '../assets/traffic-summary.png'
import DirectionIcon from './DirectionIcon.vue'
import ReportAge from './ReportAge.vue'
import { useMonitor } from '../composables/useMonitor.js'
import { useLabels } from '../utils/i18n.js'
import { bytes, format, reportTimestamp, sitesOverviewStats, timeLabel, trafficBreakdown } from '../utils/metrics.js'

const props = defineProps({ now: { type: Number, required: true } })
const { entries, ratePeaks, sites, themeOptions } = useMonitor()
const { t, locale } = useLabels()
const tooltip = shallowRef(null)
const stats = computed(() => sitesOverviewStats(sites, props.now))
const lastReport = computed(() => entries.value.reduce((latest, { row }) => {
  const timestamp = reportTimestamp(row)
  return timestamp !== null && (latest === null || timestamp > latest) ? timestamp : latest
}, null))

function peak(previous, reading) {
  return reading !== null && (previous === null || reading > previous) ? reading : previous
}

watch(stats, ({ download, upload }) => {
  const previous = ratePeaks.value
  const next = { download: peak(previous.download, download), upload: peak(previous.upload, upload) }
  if (next.download !== previous.download || next.upload !== previous.upload) ratePeaks.value = next
}, { immediate: true })

const directions = computed(() => themeOptions.value.speed_order === 'download-first'
  ? ['download', 'upload'] : ['upload', 'download'])
const directionLabels = { upload: 'up', download: 'down', total: 'summaryTotal' }

function rate(value) {
  return value === null ? null : { value: bytes(value, '/s', true, locale.value), title: bytes(value, '/s', false, locale.value) }
}

function trafficValues(traffic) {
  const breakdown = trafficBreakdown(traffic)
  const values = {}
  for (const direction of ['total', 'upload', 'download']) {
    const raw = direction === 'total' ? (breakdown ? traffic.upload + traffic.download : null) : traffic[direction]
    values[direction] = raw === null ? null : {
      value: breakdown ? format(breakdown[direction], ' ' + breakdown.unit, locale.value) : bytes(raw, '', false, locale.value),
      title: bytes(raw, '', false, locale.value)
    }
  }
  return values
}

function readingPair(first, second, labels) {
  const details = [first?.title ?? t('notReported'), second?.title ?? t('notReported')]
  return {
    left: first?.value ?? '—',
    right: second?.value ?? '—',
    details,
    description: labels[0] + ' ' + details[0] + ' · ' + labels[1] + ' ' + details[1]
  }
}

const onlineReadings = computed(() => {
  const { total, online, offline, ipv4Only, ipv6Only, dualStack } = stats.value
  return [
    ['onlineOfTotal', format(online, '', locale.value) + ' / ' + format(total, '', locale.value)],
    ['offline', format(offline, '', locale.value)],
    ['ipv4Only', format(ipv4Only, '', locale.value)],
    ['ipv6Only', format(ipv6Only, '', locale.value)],
    ['dualStack', format(dualStack, '', locale.value)]
  ]
})
const onlineTitle = computed(() => onlineReadings.value.map(([key, value]) => t(key) + ' ' + value).join(' · '))

const pairPanels = computed(() => {
  const liveLabels = [t('currentRate'), t('peakRate')]
  const trafficLabels = [t('bootTraffic'), t('periodTraffic')]
  const boot = trafficValues(stats.value.bootTraffic)
  const billing = trafficValues(stats.value.periodTraffic)
  const rates = directions.value
    .filter(key => stats.value[key] !== null || ratePeaks.value[key] !== null)
    .map(key => [directionLabels[key], readingPair(rate(stats.value[key]), rate(ratePeaks.value[key]), liveLabels)])
  const traffic = ['total', ...directions.value]
    .filter(key => boot[key] || billing[key])
    .map(key => [directionLabels[key], readingPair(boot[key], billing[key], trafficLabels)])
  return [
    { heading: 'realtimeNetwork', readings: rates, labels: liveLabels },
    { heading: 'trafficSummary', readings: traffic, labels: trafficLabels }
  ]
})

function showTooltip({ heading, readings, labels }) {
  if (tooltip.value?.heading === heading) return
  const report = heading === 'realtimeNetwork' && lastReport.value !== null
    ? t('agentLastReport') + ' · ' + timeLabel(lastReport.value)
    : ''
  if (!readings.length && !report) return
  tooltip.value = {
    heading, title: t(heading), labels, report,
    rows: readings.map(([key, pair]) => ({ key, label: t(key), details: pair.details }))
  }
}

function hideTooltip(heading) {
  if (tooltip.value?.heading === heading) tooltip.value = null
}
</script>

<template>
  <div class="aqua-overview-summary">
    <section class="aqua-summary-panel" data-summary="onlineNodes" :aria-label="t('onlineNodes')" :title="onlineTitle">
      <dl class="aqua-summary-fields">
        <div v-for="[key, value] of onlineReadings" :key="key" :data-reading="key">
          <dt class="aqua-truncate">{{ t(key) }}</dt><dd class="aqua-truncate">{{ value }}</dd>
        </div>
      </dl>
    </section>
    <section v-for="panel of pairPanels" :key="panel.heading" class="aqua-summary-panel"
      :data-summary="panel.heading" :aria-label="t(panel.heading)"
      :aria-describedby="tooltip?.heading === panel.heading ? 'aqua-summary-tooltip-' + panel.heading : undefined"
      :tabindex="panel.readings.length || (panel.heading === 'realtimeNetwork' && lastReport !== null) ? 0 : undefined"
      @pointerenter="showTooltip(panel)"
      @pointerleave="!$event.currentTarget.matches(':focus-visible') && hideTooltip(panel.heading)"
      @focus="showTooltip(panel)" @blur="!$event.currentTarget.matches(':hover') && hideTooltip(panel.heading)"
      @keydown.esc.stop="hideTooltip(panel.heading)"
    >
      <dl v-if="panel.readings.length || (panel.heading === 'realtimeNetwork' && lastReport !== null)" class="aqua-summary-fields"
        :class="{ 'aqua-summary-rates': panel.heading === 'realtimeNetwork' }">
        <div v-if="panel.heading === 'trafficSummary' && !panel.readings.some(([key]) => key === 'summaryTotal')" class="aqua-summary-leading">
          <img :src="trafficSummaryIcon" class="aqua-direction-icon aqua-summary-icon is-active" alt="" aria-hidden="true" decoding="async">
        </div>
        <div v-for="[key, pair] of panel.readings" :key="key" :data-reading="key"
          :data-rate-side="panel.heading === 'realtimeNetwork' ? (key === directionLabels[directions[0]] ? 'start' : 'end') : undefined">
          <dt>
            <img v-if="key === 'summaryTotal'" :src="trafficSummaryIcon" class="aqua-direction-icon aqua-summary-icon is-active" alt="" aria-hidden="true" decoding="async">
            <DirectionIcon v-else-if="key === 'up' || key === 'down'" :direction="key" :active="(stats[key === 'up' ? 'upload' : 'download'] ?? 0) > 0" />
            <span class="aqua-sr-only">{{ t(key) }}</span>
          </dt>
          <dd class="aqua-truncate" :aria-label="pair.description">
            <span data-side="first">{{ pair.left }}</span><span class="aqua-summary-separator"> · </span><span data-side="second">{{ pair.right }}</span>
          </dd>
        </div>
        <div v-if="panel.heading === 'realtimeNetwork' && lastReport !== null" class="aqua-summary-report">
          <dt class="aqua-sr-only">{{ t('agentLastReport') }}</dt><dd><ReportAge :timestamp="lastReport" /></dd>
        </div>
      </dl>
      <p v-else class="aqua-summary-empty" :aria-label="t('notReported')">—</p>
      <div v-if="tooltip?.heading === panel.heading" class="aqua-summary-tooltip">
        <div :id="'aqua-summary-tooltip-' + panel.heading" class="aqua-panel aqua-summary-tooltip-panel" role="tooltip">
          <p class="aqua-summary-tooltip-title">{{ tooltip.title }}</p>
          <table v-if="tooltip.rows.length">
            <thead>
              <tr><td></td><th v-for="label of tooltip.labels" :key="label" scope="col">{{ label }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="{ key, label, details } of tooltip.rows" :key="key">
                <th scope="row">{{ label }}</th>
                <td v-for="(value, index) of details" :key="index">
                  <span class="aqua-summary-tooltip-label" aria-hidden="true">{{ tooltip.labels[index] }}</span>
                  <span>{{ value }}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="tooltip.report" class="aqua-summary-tooltip-report">{{ tooltip.report }}</p>
        </div>
      </div>
    </section>
  </div>
</template>
