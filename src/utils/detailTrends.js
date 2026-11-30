import { epochMillis, number } from './metrics.js'

export const REALTIME_HOURS = 0.167
const TIME_STEPS = [5, 10, 15, 20, 30, 60, 90, 120, 150, 180, 240, 300, 600, 900, 1200, 1800,
  3600, 7200, 10_800, 14_400, 21_600, 43_200, 86_400, 172_800, 259_200, 604_800].map(seconds => seconds * 1000)

export function trendTimeGrid({ start, end }, width, labelWidth) {
  if (width <= 0 || end <= start) return []
  const duration = end - start
  const majorStep = TIME_STEPS.find(step => step * width >= duration * (labelWidth + 9)) ?? TIME_STEPS.at(-1)
  const minorStep = TIME_STEPS.find(step => majorStep % step === 0 && step * width >= duration * 12) ?? majorStep
  const ticks = []
  for (let time = Math.ceil(start / minorStep) * minorStep; time <= end; time += minorStep) {
    const position = (time - start) / duration
    const major = time % majorStep === 0
    const label = major && Math.min(position, 1 - position) * width >= labelWidth / 2 + 2
    ticks.push({ time, position, major, label })
  }
  if (!ticks.some(tick => tick.label)) ticks.push({ time: start + duration / 2, position: .5, major: false, label: true })
  return ticks
}

export function reportRows(update, messageTimestamp) {
  if (!Array.isArray(update?.samples)) return []
  return update.samples.flatMap(sample => {
    const data = sample?.data || sample?.payload || sample?.metrics
    const timestamp = epochMillis(sample?.ts ?? sample?.timestamp ?? data?.sample_timestamp ??
      data?.last_updated ?? data?.timestamp ?? update.ts ?? messageTimestamp)
    return data && typeof data === 'object' && !Array.isArray(data) && timestamp !== null
      ? [{ ...data, timestamp }]
      : []
  })
}

export function mergeReadings(persisted, live, start, end) {
  const points = new Map()
  for (const rows of [persisted, live]) {
    for (const row of rows) {
      const time = row.timestamp
      if (time >= start && time <= end) points.set(time, { ...points.get(time), ...row })
    }
  }
  return [...points.values()].sort((left, right) => left.timestamp - right.timestamp)
}

export function trendSeries(label, read, rows, current, { probe = false, axis, unit } = {}) {
  function value(row) {
    const raw = read(row)
    // An explicit timeout is a gap. A disabled probe contributes no point.
    if (probe && raw === null) return null
    return number(raw) ?? undefined
  }
  return {
    label, axis, unit, current: value(current),
    points: rows.flatMap(row => {
      const reading = value(row)
      return reading === undefined ? [] : [[row.timestamp, reading]]
    })
  }
}

export function trendTicks(series, fixedMax, integer) {
  if (fixedMax) return Array.from({ length: 5 }, (_, index) => fixedMax * (1 - index / 4))
  const max = series.reduce((highest, line) => line.points.reduce(
    (top, [, value]) => Math.max(top, value ?? 0), Math.max(highest, line.current ?? 0)
  ), 0)
  const target = Math.max(max / 4, integer || max === 0 ? 1 : 0.01)
  const magnitude = 10 ** Math.floor(Math.log10(target))
  const step = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= target) * magnitude
  const interval = integer ? Math.ceil(step) : step
  return Array.from({ length: 5 }, (_, index) => interval * (4 - index))
}
