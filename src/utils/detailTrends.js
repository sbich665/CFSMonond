import { epochMillis, number } from './metrics.js'

export const REALTIME_HOURS = 0.167

export function trendPointPosition(index, count) {
  return count === 1 ? .5 : index / (count - 1)
}

export function trendTimeLabel(timestamp, hours) {
  const date = new Date(timestamp)
  const pad = value => String(value).padStart(2, '0')
  const time = pad(date.getHours()) + ':' + pad(date.getMinutes())
  if (hours <= 1) return time + ':' + pad(date.getSeconds())
  if (hours <= 3) return time
  return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + time
}

export function trendTimeGrid(times, width, labelWidth, hours) {
  if (!times.length || width <= 0) return []
  const last = times.length - 1
  const tick = (index, align = 'center') => ({ time: times[index], position: trendPointPosition(index, times.length), align })
  if (!last) return [tick(0)]
  const labelGap = 16
  if (width < 2 * labelWidth + labelGap) {
    const middle = Math.floor(last / 2)
    const x = trendPointPosition(middle, times.length) * width
    return [tick(middle, x < labelWidth / 2 ? 'start' : 'center')]
  }

  // The stock skin uses a category axis with separate tick limits for short and long ranges.
  const limit = hours <= 3 ? 8 : 12
  const sampleWidth = width / last
  const step = Math.max(1, Math.ceil((labelWidth + labelGap) / sampleWidth))
  const edge = Math.max(1, Math.ceil((1.5 * labelWidth + labelGap) / sampleWidth))
  const interior = last - 2 * edge
  const ticks = [tick(0, 'start')]
  if (interior >= 0) {
    const count = Math.min(limit - 2, Math.floor(interior / step) + 1)
    if (count === 1) ticks.push(tick(Math.round(last / 2)))
    else {
      for (let index = 0; index < count; index++) {
        ticks.push(tick(edge + Math.round(interior * index / (count - 1))))
      }
    }
  }
  ticks.push(tick(last, 'end'))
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
