import { isPlainObject } from './config.js'

export const PROBES = [
  ['ct', 'custom_ct', 'custom_ct_name'],
  ['cu', 'custom_cu', 'custom_cu_name'],
  ['cm', 'custom_cm', 'custom_cm_name'],
  ['bd', 'custom_bd', 'custom_bd_name', 'BGP'],
  ...[1, 2, 3, 4].map(number => [
    'node_' + number, 'node_' + number, 'node_' + number + '_name', 'Node ' + number
  ])
]

const carriers = {
  ct: {
    names: { zh: '电信', 'zh-TW': '電信', en: 'Telecom', ja: 'テレコム', id: 'Telekom', fr: 'Télécom', es: 'Telecom' },
    aliases: ['中国电信', '中國電信', '中国電信', 'China Telecom', 'チャイナテレコム']
  },
  cu: {
    names: { zh: '联通', 'zh-TW': '聯通', en: 'Unicom', ja: 'ユニコム', id: 'Unicom', fr: 'Unicom', es: 'Unicom' },
    aliases: ['中国联通', '中國聯通', '中国聯通', 'China Unicom', 'チャイナユニコム']
  },
  cm: {
    names: { zh: '移动', 'zh-TW': '移動', en: 'Mobile', ja: 'モバイル', id: 'Seluler', fr: 'Mobile', es: 'Móvil' },
    aliases: ['中国移动', '中國移動', '中国移動', 'China Mobile', 'チャイナモバイル']
  }
}

function probeLabelKey(label) {
  return label.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

const standardCarrierNames = Object.fromEntries(Object.entries(carriers).map(([id, { names, aliases }]) => [
  id, new Set([...Object.values(names), ...aliases].map(probeLabelKey))
]))

const WS_FIELDS = [
  'cpu', 'load_avg', 'ram_total', 'ram_used', 'swap_total', 'swap_used', 'disk_total', 'disk_used',
  'disk', 'gpu_info', 'net_in_speed', 'net_out_speed', 'net_rx', 'net_tx', 'net_rx_monthly', 'net_tx_monthly',
  'processes', 'tcp_conn', 'udp_conn', 'cpu_cores', 'cpu_info', 'arch', 'os', 'kernel_version',
  'agent_version', 'boot_time', 'ip_v4', 'ip_v6',
  'traffic_limit', 'traffic_calc_type', 'reset_day', 'expire_date', 'price', 'currency', 'billing_cycle',
  'auto_renewal', 'tags', 'server_group', 'region', 'name',
  ...PROBES.flatMap(([key]) => ['ping_' + key, 'loss_' + key])
]

export const OFFLINE_AFTER_MS = 5 * 60_000
const MiB = 1024 ** 2
const GiB = 1024 ** 3
const DAY = 86_400_000
const byteUnits = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
const numberFormatters = new Map()
const formatTime = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
})

function numberFormatter(kind, locale, options) {
  const tag = locale || 'en'
  const key = kind + ':' + tag
  let formatter = numberFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(tag, options)
    numberFormatters.set(key, formatter)
  }
  return formatter
}

export function epochMillis(value) {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  const timestamp = Number.isFinite(numeric)
    ? numeric * (numeric < 1e12 ? 1000 : 1)
    : Date.parse(value)
  return timestamp > 0 && Number.isFinite(new Date(timestamp).getTime()) ? timestamp : null
}

export function isOnline(server, now = Date.now()) {
  const lastUpdated = reportTimestamp(server)
  return lastUpdated !== null && now - lastUpdated < OFFLINE_AFTER_MS
}

export function reportTimestamp(server) {
  return epochMillis(server?.report_timestamp) ?? epochMillis(server?.last_updated)
}

export function uptimeDays(boot, end) {
  if (!Number.isFinite(boot) || !Number.isFinite(end) || end < boot) return null
  return Math.floor((end - boot) / DAY)
}

export function number(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      (typeof value === 'string' && !value.trim())) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function nonNegative(value, maximum = Infinity) {
  const reading = number(value)
  return reading !== null && reading >= 0 ? Math.min(reading, maximum) : null
}

export function normalizeFlag(value) {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '1') return true
    if (trimmed === '0') return false
  }
  return null
}

export function fieldText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function loadAverageText(row) {
  return fieldText(row?.load_avg) || fieldText(row?.load)
}

export function format(value, suffix = '', locale) {
  return value === null || value === undefined || value === ''
    ? '—'
    : (typeof value === 'number'
      ? numberFormatter('default', locale, { maximumFractionDigits: 2 }).format(value)
      : value) + suffix
}

function byteUnitIndex(size) {
  return size >= 1024 ? Math.min(byteUnits.length - 1, Math.floor(Math.log(size) / Math.log(1024))) : 0
}

export function bytes(value, suffix = '', compact = false, locale) {
  const count = number(value)
  if (count === null) return '—'
  const index = byteUnitIndex(Math.abs(count))
  const formatter = compact
    ? numberFormatter('compact', locale, { maximumSignificantDigits: 3, useGrouping: false })
    : numberFormatter('default', locale, { maximumFractionDigits: 2 })
  return formatter.format(count / 1024 ** index) + ' ' + byteUnits[index] + suffix
}

export function shareByteUnits(readings) {
  return readings.map((reading, index) => {
    const unitStart = reading.lastIndexOf(' ')
    return unitStart >= 0 && readings[index + 1]?.endsWith(reading.slice(unitStart))
      ? reading.slice(0, unitStart) : reading
  })
}

export function trafficBreakdown({ download, upload }) {
  if (download === null || upload === null) return null
  const index = byteUnitIndex(download + upload)
  const divisor = 1024 ** index
  const scale = index === 0 ? 1 : 100
  // Add rounded directions in their shared unit so the displayed values reconcile.
  const down = Math.round(download / divisor * scale)
  const up = Math.round(upload / divisor * scale)
  return { download: down / scale, upload: up / scale, total: (down + up) / scale, unit: byteUnits[index] }
}

export function hasIpVersion(server, version) {
  return normalizeFlag(server?.['ip_v' + version]) === true
}

function addReportedBytes(total, value) {
  const count = nonNegative(value)
  return count !== null ? (total ?? 0) + count : total
}

export function mergeSwitches(site, server) {
  return { ...site?.config, ...server?.sysConfig, ...site?.list?.sysConfig }
}

export function probeWindowPoints(switches) {
  if (switches?.show_three_net_details !== true) return 0
  const points = number(switches?.latency_window?.points)
  return Number.isInteger(points) && points > 0 ? points : 20
}

export function overviewStats(entries, now) {
  const stats = {
    total: entries.length, online: 0, ipv4Only: 0, ipv6Only: 0, dualStack: 0,
    download: null, upload: null,
    bootTraffic: { download: null, upload: null }, periodTraffic: { download: null, upload: null }
  }
  for (const { row, site } of entries) {
    if (isOnline(row, now)) {
      stats.online += 1
      const v4 = hasIpVersion(row, 4)
      const v6 = hasIpVersion(row, 6)
      if (v4 && v6) stats.dualStack += 1
      else if (v4) stats.ipv4Only += 1
      else if (v6) stats.ipv6Only += 1
      stats.download = addReportedBytes(stats.download, row.net_in_speed)
      stats.upload = addReportedBytes(stats.upload, row.net_out_speed)
    }
    if (mergeSwitches(site).show_tf !== false) {
      stats.bootTraffic.download = addReportedBytes(stats.bootTraffic.download, row.net_rx)
      stats.bootTraffic.upload = addReportedBytes(stats.bootTraffic.upload, row.net_tx)
      stats.periodTraffic.download = addReportedBytes(stats.periodTraffic.download, row.net_rx_monthly)
      stats.periodTraffic.upload = addReportedBytes(stats.periodTraffic.upload, row.net_tx_monthly)
    }
  }
  if (stats.total && !stats.online) {
    stats.download = 0
    stats.upload = 0
  }
  return stats
}

export function sitesOverviewStats(sites, now = Date.now()) {
  const summary = {
    total: 0, online: 0, offline: 0, ipv4Only: 0, ipv6Only: 0, dualStack: 0,
    download: null, upload: null,
    bootTraffic: { download: null, upload: null }, periodTraffic: { download: null, upload: null }
  }
  for (const site of sites) {
    const siteEntries = (site.list?.servers ?? []).map(row => ({ site, row }))
    const entry = overviewStats(siteEntries, now)
    const apiStats = isPlainObject(site.list?.stats) ? site.list.stats : null
    const siteTotal = apiStats ? (nonNegative(apiStats.total) ?? entry.total) : entry.total
    const baseOnline = apiStats ? (nonNegative(apiStats.online) ?? entry.online) : entry.online
    const hasDelta = Boolean(apiStats && nonNegative(apiStats.online) !== null && Number.isFinite(site.list?.initialOnline))
    const siteOnline = hasDelta
      ? Math.min(siteTotal, Math.max(0, baseOnline + (entry.online - site.list.initialOnline)))
      : baseOnline
    const siteOffline = hasDelta
      ? Math.max(0, siteTotal - siteOnline)
      : (apiStats
        ? (nonNegative(apiStats.offline) ?? Math.max(0, siteTotal - siteOnline))
        : Math.max(0, siteTotal - siteOnline))

    summary.total += siteTotal
    summary.online += siteOnline
    summary.offline += siteOffline
    summary.ipv4Only += entry.ipv4Only
    summary.ipv6Only += entry.ipv6Only
    summary.dualStack += entry.dualStack

    const fallbackDown = apiStats ? nonNegative(apiStats.globalSpeedIn) : null
    const fallbackUp = apiStats ? nonNegative(apiStats.globalSpeedOut) : null
    const siteDown = entry.online > 0 && entry.download !== null
      ? entry.download
      : (apiStats && (siteOnline > 0 || entry.total === 0) && fallbackDown !== null ? fallbackDown : entry.download)
    const siteUp = entry.online > 0 && entry.upload !== null
      ? entry.upload
      : (apiStats && (siteOnline > 0 || entry.total === 0) && fallbackUp !== null ? fallbackUp : entry.upload)
    summary.download = addReportedBytes(summary.download, siteDown)
    summary.upload = addReportedBytes(summary.upload, siteUp)

    if (mergeSwitches(site).show_tf !== false) {
      const bootDown = entry.bootTraffic.download ?? (apiStats ? nonNegative(apiStats.globalNetRx) : null)
      const bootUp = entry.bootTraffic.upload ?? (apiStats ? nonNegative(apiStats.globalNetTx) : null)
      summary.bootTraffic.download = addReportedBytes(summary.bootTraffic.download, bootDown)
      summary.bootTraffic.upload = addReportedBytes(summary.bootTraffic.upload, bootUp)
      summary.periodTraffic.download = addReportedBytes(summary.periodTraffic.download, entry.periodTraffic.download)
      summary.periodTraffic.upload = addReportedBytes(summary.periodTraffic.upload, entry.periodTraffic.upload)
    }
  }
  return summary
}

export function percent(used, total) {
  return used !== null && total > 0 ? 100 * used / total : null
}

export function percentLabel(value, locale) {
  return value === null ? '—' : format(Math.round(value * 10) / 10, '%', locale)
}

export function quotaBytes(value) {
  const quota = Number.parseFloat(value) * GiB
  return Number.isFinite(quota) && quota > 0 ? quota : null
}

function trafficUsage(received, transmitted, mode) {
  const rx = nonNegative(received)
  const tx = nonNegative(transmitted)
  if (mode === 'dl') return rx
  if (mode === 'ul') return tx
  if (rx === null || tx === null) return null
  return mode === 'max' ? Math.max(rx, tx) : rx + tx
}

export function bootTrafficUsage(server) {
  return trafficUsage(server.net_rx, server.net_tx)
}

function quotaUsage(server) {
  return trafficUsage(server.net_rx_monthly, server.net_tx_monthly, server.traffic_calc_type)
}

export function capacityRows(server) {
  return [
    ['memory', number(server.ram_used), number(server.ram_total), MiB],
    ['disk', number(server.disk_used), number(server.disk_total), MiB],
    ['swap', number(server.swap_used), number(server.swap_total), MiB],
    ['traffic', quotaUsage(server), quotaBytes(server.traffic_limit), 1]
  ].filter(([key, used, total]) => {
    if (key === 'swap') return total > 0
    if (key === 'traffic') return total !== null || used !== null || bootTrafficUsage(server) !== null
    return true
  })
}

export function capacityLabel(used, total, multiplier, locale) {
  const capacity = total > 0 ? bytes(total * multiplier, '', false, locale) : ''
  if (used === null) return capacity
  const current = bytes(used * multiplier, '', false, locale)
  if (!capacity) return current
  return shareByteUnits([current, capacity]).join(' / ')
}

export function formatProbeValue(value, unit, locale) {
  return Number.isInteger(value)
    ? format(value, unit, locale)
    : numberFormatter('probe', locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + unit
}

function probeReading(value, unit, timeout, precise, locale) {
  if (value === null) return timeout
  const reading = number(value)
  if (reading === null) return ''
  return precise ? formatProbeValue(reading, unit, locale) : format(reading, unit, locale)
}

function timedProbeSamples(samples) {
  if (!Array.isArray(samples)) return []
  return samples.flatMap(sample => {
    const time = epochMillis(sample?.ts ?? sample?.timestamp)
    return time === null ? [] : [{ time, sample }]
  }).sort((a, b) => a.time - b.time)
}

function probeSeries(samples, id, maximum) {
  let total = 0
  let count = 0
  const points = samples.map(({ time, sample }) => {
    const value = number(sample[id])
    if (value === null || value < 0 || value > maximum) return { time, value: null }
    total += value
    count += 1
    return { time, value }
  })
  return count ? { points, average: total / count } : { points: [], average: null }
}

function disabledProbe(value) {
  return value === false || value === 'false'
}

export function probeWindows(ping, loss, window) {
  const points = number(window?.points)
  const configuredCount = Number.isInteger(points) && points > 0 ? points : 20
  const delays = timedProbeSamples(ping).slice(-configuredCount)
  const losses = timedProbeSamples(loss).slice(-configuredCount)
  if (!delays.length && !losses.length) return null
  const bucketCount = Math.max(configuredCount, delays.length, losses.length)
  return new Map(PROBES.map(([id]) => {
    const delay = probeSeries(delays, id, Infinity).points
    return [id, {
      delay: { points: delay, latest: delay.at(-1)?.value ?? null },
      loss: probeSeries(losses, id, 100),
      disabled: disabledProbe(losses.at(-1)?.sample[id]),
      bucketCount
    }]
  }))
}

export function probeName(probe, config, locale) {
  const [id, , field, fallback] = probe
  const configured = config[field]
  const label = typeof configured === 'string' ? probeLabelKey(configured) : ''
  if (label && !standardCarrierNames[id]?.has(label)) return configured
  const names = carriers[id]?.names
  return names?.[locale] ?? names?.en ?? fallback
}

export function probeRows(server, config, timeout, locale, includeTargets = false, windows = null) {
  return PROBES.flatMap(probe => {
    const [id, target] = probe
    const ping = server['ping_' + id]
    const loss = server['loss_' + id]
    const history = windows?.get(id)
    if (!includeTargets && (disabledProbe(loss) || (number(loss) === null && history?.disabled))) return []
    const hasWindowDelay = Boolean(history?.delay.points.length)
    const hasWindowLoss = Boolean(history?.loss.points.length)
    const windowDelay = hasWindowDelay ? (history.delay.latest ?? null) : undefined
    const latestWindowLoss = hasWindowLoss ? (history.loss.points.at(-1)?.value ?? null) : undefined
    const latestDelay = ping !== undefined ? ping : windowDelay
    const parsedDelay = number(latestDelay)
    const delayValue = parsedDelay !== null && parsedDelay < 0 ? null : latestDelay
    const lossCandidate = loss !== undefined ? loss : latestWindowLoss
    const parsedLoss = number(lossCandidate)
    const lossValue = parsedLoss !== null && parsedLoss < 0 ? null : lossCandidate
    const delay = probeReading(delayValue, ' ms', timeout, !includeTargets, locale)
    const lossRate = probeReading(lossValue, '%', timeout, !includeTargets, locale)
    const address = server[target]
    if (!delay && !lossRate && !(includeTargets && address)) return []
    return [{
      id, address, name: probeName(probe, config, locale),
      delay, lossRate, delayTimeout: delayValue === null, lossTimeout: lossValue === null,
      delayFromWindow: ping === undefined && hasWindowDelay, lossAveraged: false,
      trend: hasWindowDelay || hasWindowLoss ? history : null
    }]
  })
}

export function expiryInfo(value, now = Date.now()) {
  const date = String(value ?? '').trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0]
  if (!date) return null
  const expiry = new Date(date + 'T00:00:00Z')
  if (!Number.isFinite(expiry.getTime()) || expiry.toISOString().slice(0, 10) !== date) return null
  const today = new Date(now)
  const localDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return { date, days: Math.round((expiry.getTime() - localDay) / DAY) }
}

export function expiryText(expiry, t) {
  const days = expiry?.days
  if (days === undefined || days === null) return ''
  if (days === 0) return t('expiresToday')
  return t(days > 0 ? 'daysLeft' : 'daysPast', { days: Math.abs(days) })
}

export function formatFee(server, switches, t, billingUnit, locale) {
  if (switches?.show_price === false || !server) return ''
  const price = number(server.price)
  if (price === 0 || price === -1) return t('free')
  if (price === null || price < 0) return ''
  const amount = [fieldText(server.currency), fieldText(server.price) || format(price, '', locale)].filter(Boolean).join(' ')
  const cycle = fieldText(server.billing_cycle)
  return cycle ? amount + ' / ' + billingUnit(cycle) : amount
}

function overviewSortValue({ row, site }, order, now) {
  const switches = mergeSwitches(site)
  switch (order) {
    case 'trafficUsed':
      return switches?.show_tf === false ? null : quotaUsage(row)
    case 'trafficPercent':
      return switches?.show_tf === false ? null : percent(quotaUsage(row), quotaBytes(row.traffic_limit))
    case 'upload':
    case 'download': {
      if (!isOnline(row, now)) return null
      return nonNegative(order === 'upload' ? row.net_out_speed : row.net_in_speed)
    }
    case 'expiry':
      return switches?.show_expire === false ? null : expiryInfo(row.expire_date, now)?.days ?? null
    default:
      return null
  }
}

export function sortOverviewEntries(entries, order, now) {
  if (order === 'default') {
    const online = []
    const offline = []
    for (const entry of entries) {
      const group = isOnline(entry.row, now) ? online : offline
      group.push(entry)
    }
    return online.concat(offline)
  }
  const direction = order === 'expiry' ? 1 : -1
  return entries.map(entry => ({ entry, value: overviewSortValue(entry, order, now) }))
    .sort((a, b) => {
      if (a.value === b.value) return 0
      if (a.value === null) return 1
      if (b.value === null) return -1
      return direction * (a.value - b.value)
    }).map(({ entry }) => entry)
}

export function timeLabel(value) {
  const timestamp = epochMillis(value)
  return timestamp === null ? '—' : formatTime.format(timestamp)
}

export function formatDuration(ms, t) {
  if (!Number.isFinite(ms) || ms < 0) return t('notReported')
  if (ms < 60_000) return t('secondsCount', { count: Math.floor(ms / 1000) })
  const totalMinutes = Math.floor(ms / 60_000)
  if (ms < 3_600_000) return t('minutes', { minutes: totalMinutes })
  const totalHours = Math.floor(ms / 3_600_000)
  if (ms < DAY) {
    const minutes = totalMinutes % 60
    return minutes ? t('hours', { hours: totalHours }) + ' ' + t('minutes', { minutes }) : t('hours', { hours: totalHours })
  }
  const days = Math.floor(ms / DAY)
  const hours = totalHours % 24
  return hours ? t('days', { days }) + ' ' + t('hours', { hours }) : t('days', { days })
}

export function gpuDevices(value) {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return []
    }
  }
  if (!Array.isArray(value)) return []
  return value.flatMap((device, index) => {
    if (!isPlainObject(device)) return []
    const id = typeof device.id === 'number' && Number.isFinite(device.id) ? String(device.id) : fieldText(device.id)
    const name = fieldText(device.name)
    const readings = Object.fromEntries(['info', 'mem_used', 'mem_total', 'sm_clock', 'power'].map(key => [
      key, nonNegative(device[key])
    ]))
    if (!name && Object.values(readings).every(reading => reading === null)) return []
    return [{ ...readings, id, key: id || 'index:' + index, label: name || (id ? 'GPU ' + id : 'GPU') }]
  })
}

export function sampleMetrics(sample) {
  const data = sample?.data || sample?.payload || sample?.metrics
  return isPlainObject(data) ? data : null
}

export function sampleTimestamp(sample, data, fallbackTimestamp) {
  return epochMillis(
    sample?.ts ?? sample?.timestamp ?? data?.sample_timestamp ??
    data?.last_updated ?? data?.timestamp ?? fallbackTimestamp
  )
}

const NON_PROBE_WS_FIELDS = WS_FIELDS.filter(field => !field.startsWith('ping_') && !field.startsWith('loss_'))

function seedProbeWindow(entries) {
  const map = new Map()
  mergeProbeWindowEntries(map, entries)
  return map
}

function mergeProbeWindowEntries(map, entries) {
  if (!Array.isArray(entries)) return false
  let changed = false
  for (const entry of entries) {
    if (!isPlainObject(entry)) continue
    const ts = epochMillis(entry.ts ?? entry.timestamp)
    if (ts === null) continue
    const { timestamp: _ignored, ...rest } = entry
    map.set(ts, { ...map.get(ts), ...rest, ts })
    changed = true
  }
  return changed
}

function extractProbeData(data, time) {
  const pingScalars = {}
  const lossScalars = {}
  const pingWindowSample = {}
  const lossWindowSample = {}
  let hasPingWindowSample = false
  let hasLossWindowSample = false
  let hasPingScalar = false
  let hasLossScalar = false
  let pingArrayTime = null
  let lossArrayTime = null

  const pingArray = Array.isArray(data.ping) ? data.ping : null
  if (pingArray) {
    const entries = timedProbeSamples(pingArray)
    pingArrayTime = entries.at(-1)?.time ?? null
    for (const { sample } of entries) {
      for (const [id] of PROBES) {
        if (Object.hasOwn(sample, id) && sample[id] !== undefined) {
          pingScalars[id] = sample[id]
          hasPingScalar = true
        }
      }
    }
  } else if (isPlainObject(data.ping)) {
    for (const [id] of PROBES) {
      if (Object.hasOwn(data.ping, id) && data.ping[id] !== undefined) {
        pingScalars[id] = data.ping[id]
        pingWindowSample[id] = data.ping[id]
        hasPingScalar = true
        hasPingWindowSample = true
      }
    }
  }

  const lossArray = Array.isArray(data.loss) ? data.loss : null
  if (lossArray) {
    const entries = timedProbeSamples(lossArray)
    lossArrayTime = entries.at(-1)?.time ?? null
    for (const { sample } of entries) {
      for (const [id] of PROBES) {
        if (Object.hasOwn(sample, id) && sample[id] !== undefined) {
          lossScalars[id] = sample[id]
          hasLossScalar = true
        }
      }
    }
  } else if (isPlainObject(data.loss)) {
    for (const [id] of PROBES) {
      if (Object.hasOwn(data.loss, id) && data.loss[id] !== undefined) {
        lossScalars[id] = data.loss[id]
        lossWindowSample[id] = data.loss[id]
        hasLossScalar = true
        hasLossWindowSample = true
      }
    }
  }

  const pingFlatSample = {}
  const lossFlatSample = {}
  let hasPingFlat = false
  let hasLossFlat = false
  for (const [id] of PROBES) {
    const pingKey = 'ping_' + id
    if (Object.hasOwn(data, pingKey) && data[pingKey] !== undefined) {
      pingScalars[id] = data[pingKey]
      pingFlatSample[id] = data[pingKey]
      hasPingScalar = true
      hasPingFlat = true
    }
    const lossKey = 'loss_' + id
    if (Object.hasOwn(data, lossKey) && data[lossKey] !== undefined) {
      lossScalars[id] = data[lossKey]
      lossFlatSample[id] = data[lossKey]
      hasLossScalar = true
      hasLossFlat = true
    }
  }

  const pingObjTime = isPlainObject(data.ping) ? (epochMillis(data.ping.ts ?? data.ping.timestamp) ?? time) : time
  const lossObjTime = isPlainObject(data.loss) ? (epochMillis(data.loss.ts ?? data.loss.timestamp) ?? time) : time
  const hasProbe = hasPingScalar || hasLossScalar || pingArrayTime !== null || lossArrayTime !== null
  const probeTime = Math.max(
    hasPingWindowSample ? pingObjTime : 0,
    hasLossWindowSample ? lossObjTime : 0,
    hasPingFlat || hasLossFlat ? time : 0,
    pingArrayTime ?? 0,
    lossArrayTime ?? 0
  )

  return {
    hasProbe,
    probeTime: hasProbe ? probeTime : time,
    pingScalars,
    lossScalars,
    pingArray,
    lossArray,
    pingWindowSample,
    lossWindowSample,
    hasPingWindowSample,
    hasLossWindowSample,
    pingFlatSample,
    lossFlatSample,
    hasPingFlat,
    hasLossFlat,
    pingObjTime,
    lossObjTime
  }
}

export function latestReportPatch(row, update, messageTimestamp, options = {}) {
  if (!Array.isArray(update?.samples)) return null
  const knownTimestamp = epochMillis(row.sample_timestamp ?? row.timestamp) ?? epochMillis(row.last_updated) ?? 0
  const knownProbeTimestamp = epochMillis(row.probe_timestamp)
    ?? Math.max(
      epochMillis(row.ping?.at(-1)?.ts ?? row.ping?.at(-1)?.timestamp) ?? 0,
      epochMillis(row.loss?.at(-1)?.ts ?? row.loss?.at(-1)?.timestamp) ?? 0
    )
  const ordered = update.samples.map(sample => {
    const data = sampleMetrics(sample)
    const time = data ? sampleTimestamp(sample, data, update.ts ?? messageTimestamp) : null
    if (time === null || !data) return null
    const probe = extractProbeData(data, time)
    const applyAll = time >= knownTimestamp
    const applyProbes = probe.hasProbe && time >= knownProbeTimestamp
    return applyAll || applyProbes ? { time, data, probe, applyAll, applyProbes } : null
  }).filter(Boolean).sort((left, right) => left.time - right.time)

  if (!ordered.length) return null
  const trackWindows = options?.windowPoints > 0 || Array.isArray(row.ping) || Array.isArray(row.loss)
  const maxPoints = trackWindows
    ? Math.max(1, Number(options?.windowPoints) || row.ping?.length || row.loss?.length || 20)
    : 0
  const pingMap = trackWindows ? seedProbeWindow(row.ping) : null
  const lossMap = trackWindows ? seedProbeWindow(row.loss) : null
  let pingChanged = false
  let lossChanged = false

  const patch = {}
  for (const { time, data, probe, applyAll, applyProbes } of ordered) {
    if (applyAll) {
      if (data.load_avg === undefined && typeof data.load === 'string') patch.load_avg = data.load
      for (const field of NON_PROBE_WS_FIELDS) {
        if (Object.hasOwn(data, field) && data[field] !== undefined) patch[field] = data[field]
      }
      patch.sample_timestamp = time
    }
    if (applyProbes) {
      for (const [id, value] of Object.entries(probe.pingScalars)) patch['ping_' + id] = value
      for (const [id, value] of Object.entries(probe.lossScalars)) patch['loss_' + id] = value
      if (trackWindows) {
        if (mergeProbeWindowEntries(pingMap, probe.pingArray)) pingChanged = true
        if (mergeProbeWindowEntries(lossMap, probe.lossArray)) lossChanged = true
        if (probe.hasPingWindowSample) {
          pingMap.set(probe.pingObjTime, { ...pingMap.get(probe.pingObjTime), ...probe.pingWindowSample, ts: probe.pingObjTime })
          pingChanged = true
        }
        if (probe.hasLossWindowSample) {
          lossMap.set(probe.lossObjTime, { ...lossMap.get(probe.lossObjTime), ...probe.lossWindowSample, ts: probe.lossObjTime })
          lossChanged = true
        }
        if (probe.hasPingFlat) {
          pingMap.set(time, { ...pingMap.get(time), ...probe.pingFlatSample, ts: time })
          pingChanged = true
        }
        if (probe.hasLossFlat) {
          lossMap.set(time, { ...lossMap.get(time), ...probe.lossFlatSample, ts: time })
          lossChanged = true
        }
      }
      patch.probe_timestamp = Math.max(patch.probe_timestamp ?? 0, probe.probeTime)
    }
  }
  if (trackWindows) {
    if (pingChanged) patch.ping = [...pingMap.values()].sort((a, b) => a.ts - b.ts).slice(-maxPoints)
    if (lossChanged) patch.loss = [...lossMap.values()].sort((a, b) => a.ts - b.ts).slice(-maxPoints)
  }
  const received = epochMillis(update.reportTs ?? update.report_timestamp)
    ?? epochMillis(messageTimestamp)
    ?? patch.sample_timestamp
    ?? patch.probe_timestamp
  patch.last_updated = Math.max(received, reportTimestamp(row) ?? 0)
  patch.report_timestamp = patch.last_updated
  return patch
}
