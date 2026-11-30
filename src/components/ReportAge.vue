<script setup>
import { computed, inject } from 'vue'
import { ReportClockKey } from '../composables/usePageActivity.js'
import { useLabels } from '../utils/i18n.js'
import { timeLabel } from '../utils/metrics.js'

const props = defineProps({ timestamp: { type: Number, required: true } })
const clock = inject(ReportClockKey)
const { t } = useLabels()
const formatted = computed(() => {
  const seconds = Math.max(0, Math.floor((clock.value - props.timestamp) / 1000))
  if (seconds === 0) return t('freshReport')
  if (seconds < 60) return t('reportSecondsAgo', { count: seconds })
  if (seconds < 3600) return t('reportMinutesAgo', { count: Math.floor(seconds / 60) })
  if (seconds < 86400) return t('reportHoursAgo', { count: Math.floor(seconds / 3600) })
  return t('reportDaysAgo', { count: Math.floor(seconds / 86400) })
})
const iso = computed(() => new Date(props.timestamp).toISOString())
const title = computed(() => t('agentLastReport') + ' · ' + timeLabel(props.timestamp))
</script>

<template>
  <time class="aqua-report-age" :datetime="iso" :title="title">{{ formatted }}</time>
</template>
