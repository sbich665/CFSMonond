<script setup>
import { computed, watch } from 'vue'
import { useMonitor } from '../composables/useMonitor.js'
import { useLabels } from '../utils/i18n.js'
import { bytes, format, overviewStats, trafficBreakdown } from '../utils/metrics.js'

const props = defineProps({ now: { type: Number, required: true } })
const { entries, ratePeaks, themeOptions } = useMonitor()
const { t } = useLabels()
const stats = computed(() => overviewStats(entries.value, props.now))
const arrows = { up: '⬆️', down: '⬇️' }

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
  return value === null ? null : { value: bytes(value, '/s', true), title: bytes(value, '/s') }
}

function trafficValues(traffic) {
  const breakdown = trafficBreakdown(traffic)
  const values = {}
  for (const direction of ['total', 'upload', 'download']) {
    const raw = direction === 'total' ? (breakdown ? traffic.upload + traffic.download : null) : traffic[direction]
    values[direction] = raw === null ? null : {
      value: breakdown ? format(breakdown[direction], ' ' + breakdown.unit) : bytes(raw),
      title: format(raw, ' B')
    }
  }
  return values
}

function readingPair(first, second, labels) {
  const left = first?.value ?? '—'
  const right = second?.value ?? '—'
  const unit = right.slice(right.lastIndexOf(' ') + 1)
  return {
    left: left.endsWith(' ' + unit) ? left.slice(0, -(unit.length + 1)) : left,
    right,
    title: labels[0] + ' ' + (first?.title ?? t('notReported')) + ' / ' + labels[1] + ' ' + (second?.title ?? t('notReported'))
  }
}

const onlineReadings = computed(() => {
  const { total, online, ipv4Only, ipv6Only, dualStack } = stats.value
  return [
    ['onlineOfTotal', format(online) + ' / ' + format(total)], ['offline', format(total - online)],
    ['ipv4Only', format(ipv4Only)], ['ipv6Only', format(ipv6Only)], ['dualStack', format(dualStack)]
  ]
})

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
  return [['realtimeNetwork', rates], ['trafficSummary', traffic]]
})
</script>

<template>
  <div class="aqua-overview-summary">
    <section class="aqua-summary-panel" data-summary="onlineNodes" :aria-label="t('onlineNodes')" tabindex="0">
      <dl class="aqua-summary-fields">
        <div v-for="[key, value] of onlineReadings" :key="key" :data-reading="key">
          <dt>{{ t(key) }}</dt><dd>{{ value }}</dd>
        </div>
      </dl>
    </section>
    <section v-for="[heading, readings] of pairPanels" :key="heading" class="aqua-summary-panel"
      :data-summary="heading" :aria-label="t(heading)" tabindex="0"
    >
      <dl v-if="readings.length" class="aqua-summary-fields">
        <div v-for="[key, pair] of readings" :key="key" :data-reading="key">
          <dt :title="t(key)" :class="{ 'aqua-sr-only': key === 'summaryTotal' }">
            <span v-if="arrows[key]" class="aqua-emoji-arrow" aria-hidden="true">{{ arrows[key] }}</span>
            <span class="aqua-sr-only">{{ t(key) }}</span>
          </dt>
          <dd :title="pair.title" :aria-label="pair.title">
            <span data-side="first">{{ pair.left }}</span><span class="aqua-summary-slash"> / </span><span data-side="second">{{ pair.right }}</span>
          </dd>
        </div>
      </dl>
      <p v-else class="aqua-summary-empty" :aria-label="t('notReported')">—</p>
    </section>
  </div>
</template>
