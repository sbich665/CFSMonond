<script setup>
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { trendPointPosition, trendTicks, trendTimeGrid } from '../utils/detailTrends.js'
import { bytes, format, timeLabel } from '../utils/metrics.js'
import { useLabels } from '../utils/i18n.js'

const props = defineProps({
  title: { type: String, required: true },
  series: { type: Array, required: true },
  hours: { type: Number, required: true },
  gap: { type: Number, required: true },
  unit: { type: String, default: '' },
  max: { type: Number, default: null },
  integer: Boolean,
  rightInteger: Boolean
})
const { t, locale } = useLabels()
const canvas = useTemplateRef('canvas')
const plotInset = 2
const plotWidth = ref(0)
const axisStart = ref(0)
const axisEnd = ref(0)
const timeLabelWidth = ref(0)
const pointerTime = ref(null)
const keyboardTime = ref(null)
const activeTime = computed(() => pointerTime.value ?? keyboardTime.value)
const colors = ['#157bdb', '#168b76', '#b96c17', '#8b55ba', '#c64866', '#17869f', '#687d26', '#926147']
const left = computed(() => props.series.filter(line => line.axis !== 'right'))
const right = computed(() => props.series.filter(line => line.axis === 'right'))
const leftTicks = computed(() => trendTicks(left.value, props.max, props.integer))
const rightTicks = computed(() => trendTicks(right.value, null, props.rightInteger))
const tickIntervals = computed(() => leftTicks.value.length - 1)
const sampleTimes = computed(() => [...new Set(props.series.flatMap(line => line.points.map(([time]) => time)))].sort((a, b) => a - b))
const timePositions = computed(() => new Map(sampleTimes.value.map((time, index, times) =>
  [time, trendPointPosition(index, times.length)])))
const activeReadings = computed(() => props.series.flatMap((line, index) => {
  const point = line.points.find(([time]) => time === activeTime.value)
  return point ? [{ label: line.label, index, reading: valueLabel(point[1], line.unit) }] : []
}))
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  ...(props.hours > 3 ? { month: '2-digit', day: '2-digit' } : {}),
  hour: '2-digit', minute: '2-digit', ...(props.hours <= 1 ? { second: '2-digit' } : {}),
  hourCycle: 'h23'
}))
const timeTicks = computed(() => trendTimeGrid(sampleTimes.value, plotWidth.value, timeLabelWidth.value))
let observer

function valueLabel(value, unit = props.unit) {
  if (value === null) return t('timeout')
  if (value === undefined) return '—'
  return unit === 'B/s' ? bytes(value, '/s') : format(value, unit)
}

function position(time) {
  return timePositions.value.get(time)
}

function plotX(fraction) {
  return plotInset + plotWidth.value * fraction
}

function paint() {
  const target = canvas.value
  if (!target) return
  const bounds = target.getBoundingClientRect()
  const styles = getComputedStyle(target)
  const borderStart = parseFloat(styles.borderLeftWidth)
  const borderEnd = parseFloat(styles.borderRightWidth)
  const width = bounds.width - borderStart - borderEnd
  const height = bounds.height - parseFloat(styles.borderTopWidth) - parseFloat(styles.borderBottomWidth)
  if (width <= 2 * plotInset || height <= 0) return
  plotWidth.value = width - 2 * plotInset
  axisStart.value = borderStart + plotInset
  axisEnd.value = borderEnd + plotInset
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  target.width = Math.round(width * ratio)
  target.height = Math.round(height * ratio)
  const context = target.getContext('2d')
  if (!context) return
  context.font = styles.fontSize + ' ' + styles.fontFamily
  const times = sampleTimes.value
  timeLabelWidth.value = times.length ? Math.ceil(Math.max(...[times[0], times.at(-1)].map(time =>
    context.measureText(timeFormat.value.format(time)).width))) : 0
  context.scale(target.width / width, target.height / height)
  context.strokeStyle = styles.getPropertyValue('--aqua-line').trim()
  context.lineWidth = .6
  context.beginPath()
  const intervals = tickIntervals.value
  for (let index = 1; index < intervals; index++) {
    const y = height * index / intervals
    context.moveTo(0, y)
    context.lineTo(width, y)
  }
  for (const tick of timeTicks.value) {
    const x = plotX(tick.position)
    context.moveTo(x, 0)
    context.lineTo(x, height)
  }
  context.stroke()
  context.lineJoin = 'round'
  context.lineCap = 'round'
  props.series.forEach((line, index) => {
    const color = colors[index % colors.length]
    const top = (line.axis === 'right' ? rightTicks.value : leftTicks.value)[0]
    context.lineWidth = 1.8
    context.strokeStyle = color
    context.setLineDash(line.axis === 'right' ? [4, 3] : [])
    context.beginPath()
    let previous = null
    for (const [time, value] of line.points) {
      if (value === null) {
        previous = null
        continue
      }
      const x = plotX(position(time))
      const y = height - 2 - (height - 4) * Math.max(0, Math.min(value / top, 1))
      if (previous === null || time - previous > props.gap) {
        context.moveTo(x, y)
        context.lineTo(x + .12, y)
      } else {
        context.lineTo(x, y)
      }
      previous = time
    }
    context.stroke()
  })
  const activePosition = position(activeTime.value)
  if (activePosition !== undefined) {
    const x = plotX(activePosition)
    context.strokeStyle = styles.getPropertyValue('--aqua-muted').trim()
    context.lineWidth = 1
    context.setLineDash([3, 3])
    context.beginPath()
    context.moveTo(x, 0)
    context.lineTo(x, height)
    context.stroke()
  }
}

function seek(event) {
  if (!sampleTimes.value.length || !plotWidth.value) return
  const bounds = canvas.value.getBoundingClientRect()
  const fraction = (event.clientX - bounds.left - axisStart.value) / plotWidth.value
  const last = sampleTimes.value.length - 1
  const index = Math.round(fraction * last)
  pointerTime.value = sampleTimes.value[Math.max(0, Math.min(last, index))]
}

function moveBy(direction) {
  const times = sampleTimes.value
  const next = times.indexOf(activeTime.value) + direction
  pointerTime.value = null
  keyboardTime.value = times[Math.max(0, Math.min(times.length - 1, next))] ?? null
}

watch(sampleTimes, times => {
  if (pointerTime.value !== null && !times.includes(pointerTime.value)) pointerTime.value = null
  if (keyboardTime.value !== null && !times.includes(keyboardTime.value)) keyboardTime.value = times.at(-1) ?? null
})
watch([() => props.series, () => props.gap, timeFormat, activeTime], paint, { flush: 'post' })
onMounted(() => {
  observer = new ResizeObserver(paint)
  observer.observe(canvas.value)
})
onUnmounted(() => observer.disconnect())
</script>

<template>
  <article class="aqua-panel aqua-chart-panel">
    <h3 :title="title">{{ title }}</h3>
    <ul class="aqua-chart-legend">
      <li v-for="(line, index) of series" :key="index">
        <i :style="{ backgroundColor: colors[index % colors.length] }" aria-hidden="true"></i>
        <span :title="line.label">{{ line.label }}</span>
      </li>
    </ul>
    <div class="aqua-chart" :class="{ 'has-right-axis': right.length }" :style="{ '--aqua-tick-intervals': tickIntervals }">
      <div class="aqua-y-axis" aria-hidden="true">
        <span v-for="(value, index) of leftTicks" :key="index">{{ valueLabel(value) }}</span>
      </div>
      <div class="aqua-chart-plot">
        <canvas ref="canvas" class="aqua-trend" role="img" :aria-label="title"
          :tabindex="sampleTimes.length ? 0 : undefined"
          @pointermove="seek" @pointerdown="seek" @pointerleave="pointerTime = null"
          @focus="keyboardTime = sampleTimes.at(-1) ?? null" @blur="keyboardTime = null"
          @keydown.left.prevent="moveBy(-1)" @keydown.right.prevent="moveBy(1)"
        ></canvas>
        <p v-if="!sampleTimes.length" class="aqua-chart-empty">{{ t('emptyHistory') }}</p>
        <div v-if="activeReadings.length" class="aqua-chart-tooltip" :class="{ 'is-left': position(activeTime) > .5 }"
          aria-live="polite"
        >
          <time :datetime="new Date(activeTime).toISOString()">{{ timeLabel(activeTime) }}</time>
          <dl>
            <div v-for="{ label, index, reading } of activeReadings" :key="index">
              <dt>{{ label }}</dt><dd>{{ reading }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <div v-if="right.length" class="aqua-y-axis aqua-y-axis-right" aria-hidden="true">
        <span v-for="(value, index) of rightTicks" :key="index">{{ valueLabel(value, '') }}</span>
      </div>
      <div class="aqua-x-axis" aria-hidden="true" :style="{ marginInlineStart: axisStart + 'px', marginInlineEnd: axisEnd + 'px' }">
        <span v-for="{ time, position, align } of timeTicks" :key="time" :data-align="align"
          :style="{ left: position * 100 + '%' }">{{ timeFormat.format(time) }}</span>
      </div>
    </div>
  </article>
</template>
