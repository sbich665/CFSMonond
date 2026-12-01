import {
  PROBES, gpuDevices, loadAverageText, number, percent, probeName, sampleMetrics, sampleTimestamp
} from './metrics.js'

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
    const data = sampleMetrics(sample)
    const timestamp = data ? sampleTimestamp(sample, data, update.ts ?? messageTimestamp) : null
    return timestamp !== null ? [{ ...data, timestamp }] : []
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
    const reading = number(raw)
    if (reading === null) return undefined
    return probe && reading < 0 ? null : reading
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

export function buildDetailCharts({ server, points = [], switches = {}, locale, t } = {}) {
  const current = server ?? {}
  const line = (label, read, options) => trendSeries(label, read, points, current, options)
  const field = (label, key, options) => line(t(label), row => row[key], options)
  const capacity = key => row => percent(number(row[key + '_used']), number(row[key + '_total']))
  const probeLines = prefix => PROBES.map(probe =>
    line(probeName(probe, switches, locale), row => row[prefix + probe[0]], { probe: true }))
  const ioLines = [
    ['read_bps'], ['write_bps'], ['read_iops', ' ops/s'], ['write_iops', ' ops/s'], ['await_ms', ' ms'], ['util', '%']
  ].map(([key, unit]) => line(t(key), row => row.disk?.[key], { axis: unit ? 'right' : undefined, unit }))
  const gpuByRow = new Map()
  const gpuNames = new Map()
  for (const row of [...points, current]) {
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
      line(t('minutes', { minutes }), row => loadAverageText(row).split(/[\s,]+/)[index])) },
    { key: 'gpu', title: 'GPU', unit: '%', max: 100, optional: true, series: [...gpuNames].map(([key, label]) =>
      line(label, row => gpuByRow.get(row)?.find(gpu => gpu.key === key)?.info)) }
  ]
  return list.map(chart => ({ ...chart, series: chart.series.filter(item => item.current !== undefined || item.points.length) }))
    .filter(chart => !chart.optional || chart.series.length)
}
