<script setup>
import { computed, ref, watchPostEffect } from 'vue'
import { useLabels } from '../utils/i18n.js'
import { formatProbeValue, timeLabel } from '../utils/metrics.js'

const props = defineProps({
  kind: { type: String, required: true },
  name: { type: String, required: true },
  trend: { type: Object, required: true }
})
const { t } = useLabels()
const canvas = ref(null)
const label = computed(() => props.name + ' · ' + t(props.kind === 'delay' ? 'delayTrace' : 'lossTrace'))
const series = computed(() => props.trend[props.kind].points)
const tooltip = ref('')
const lineWidth = 3.6
const inset = Math.ceil(lineWidth / 2) + 1

function hoverBucket(event) {
  const target = event.currentTarget
  const box = target.getBoundingClientRect()
  const x = (event.clientX - box.left) * target.width / box.width
  const relativeX = Math.min(1 - Number.EPSILON, Math.max(0, (x - inset) / (target.width - 2 * inset)))
  const index = Math.floor(relativeX * props.trend.bucketCount)
  const point = series.value[index]
  if (!point) {
    tooltip.value = ''
    return
  }
  const value = point.value === null ? t('notReported') : formatProbeValue(point.value, props.kind === 'delay' ? ' ms' : '%')
  tooltip.value = timeLabel(point.time) + ' · ' + value
}

watchPostEffect(() => {
  const target = canvas.value
  const context = target?.getContext('2d')
  if (!context) return
  const { width, height } = target
  const points = series.value.map(point => point.value === null ? null : Number(point.value.toFixed(2)))
  const values = points.filter(value => value !== null)
  const latency = props.kind === 'delay'
  const min = latency ? Math.min(...values) : 0
  const max = latency ? Math.max(...values) : 100
  context.clearRect(0, 0, width, height)
  context.lineWidth = lineWidth
  context.lineCap = 'round'
  context.lineJoin = 'round'

  context.beginPath()
  context.strokeStyle = latency ? '#1878dd' : '#c07629'
  context.setLineDash(latency ? [] : [6, 4])
  let previous = false
  for (const [index, value] of points.entries()) {
    if (value === null) {
      previous = false
      continue
    }
    const x = inset + (width - 2 * inset) * ((index + 0.5) / props.trend.bucketCount)
    const fraction = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0.5
    const y = inset + (height - 2 * inset) * (1 - fraction)
    if (!previous) {
      context.moveTo(x, y)
      context.lineTo(x + 0.01, y)
    } else {
      context.lineTo(x, y)
    }
    previous = true
  }
  context.stroke()
})
</script>

<template>
  <canvas ref="canvas" class="aqua-probe-sparkline" width="132" height="44"
    role="img" :aria-label="label" :title="tooltip || label" @pointermove="hoverBucket" @pointerleave="tooltip = ''"
  ></canvas>
</template>
