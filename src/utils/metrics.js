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
  ...PROBES.flatMap(([key]) => ['ping_' + key, 'loss_' + key])
]

export const OFFLINE_AFTER_MS = 5 * 60_000
const MiB = 1024 ** 2
const GiB = 1024 ** 3
const DAY = 86_400_000
const byteUnits = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
const formatNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const compactNumber = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3, useGrouping: false })
const formatTime = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
})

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

export function fieldText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function format(value, suffix = '') {
  return value === null || value === undefined || value === ''
    ? '—'
    : (typeof value === 'number' ? formatNumber.format(value) : value) + suffix
}

function byteUnitIndex(size) {
  return size >= 1024 ? Math.min(byteUnits.length - 1, Math.floor(Math.log(size) / Math.log(1024))) : 0
}

export function bytes(value, suffix = '', compact = false) {
  const count = number(value)
  if (count === null) return '—'
  const index = byteUnitIndex(Math.abs(count))
  const formatter = compact ? compactNumber : formatNumber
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
  return String(server['ip_v' + version] ?? '').trim() === '1'
}

function addReportedBytes(total, value) {
  const count = number(value)
  return count !== null && count >= 0 ? (total ?? 0) + count : total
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
    if (site.list?.sysConfig?.show_tf !== false) {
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

export function percent(used, total) {
  return used !== null && total > 0 ? 100 * used / total : null
}

export function percentLabel(value) {
  return value === null ? '—' : format(Math.round(value * 10) / 10, '%')
}

export function quotaBytes(value) {
  const quota = Number.parseFloat(value) * GiB
  return Number.isFinite(quota) && quota > 0 ? quota : null
}

function trafficUsage(received, transmitted, mode) {
  const rx = number(received)
  const tx = number(transmitted)
  if (mode === 'dl') return rx !== null && rx >= 0 ? rx : null
  if (mode === 'ul') return tx !== null && tx >= 0 ? tx : null
  if (rx === null || tx === null || rx < 0 || tx < 0) return null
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

export function capacityLabel(used, total, multiplier) {
  const capacity = total > 0 ? bytes(total * multiplier) : ''
  if (used === null) return capacity
  const current = bytes(used * multiplier)
  if (!capacity) return current
  return shareByteUnits([current, capacity]).join(' / ')
}

const probeNumber = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function formatProbeValue(value, unit) {
  return Number.isInteger(value) ? format(value, unit) : probeNumber.format(value) + unit
}

function probeReading(value, unit, timeout, precise) {
  if (value === null) return timeout
  const reading = number(value)
  if (reading === null) return ''
  return precise ? formatProbeValue(reading, unit) : format(reading, unit)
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
  const delays = timedProbeSamples(ping)
  const losses = timedProbeSamples(loss)
  if (!delays.length && !losses.length) return null
  const points = number(window?.points)
  const configuredCount = Number.isInteger(points) && points > 0 ? points : 20
  const bucketCount = Math.max(configuredCount, delays.length, losses.length)
  return new Map(PROBES.map(([id]) => {
    const delay = probeSeries(delays, id, Infinity).points
    return [id, {
      delay: { points: delay, latest: delay.findLast(point => point.value !== null)?.value ?? null },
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
    const windowDelay = history?.delay.latest ?? null
    const lossAverage = history?.loss.average ?? null
    const latestDelay = windowDelay ?? ping
    // The native skin shows timeout for a delay whose integer part is zero.
    const delayValue = !includeTargets && number(latestDelay) !== null && Number(latestDelay) < 1 ? null : latestDelay
    const lossValue = lossAverage ?? loss
    const delay = probeReading(delayValue, ' ms', timeout, !includeTargets)
    const lossRate = probeReading(lossValue, '%', timeout, !includeTargets)
    const address = server[target]
    if (!delay && !lossRate && !(includeTargets && address)) return []
    return [{
      id, address, name: probeName(probe, config, locale),
      delay, lossRate, delayTimeout: delayValue === null, lossTimeout: lossValue === null,
      delayFromWindow: windowDelay !== null, lossAveraged: lossAverage !== null,
      trend: windowDelay !== null || lossAverage !== null ? history : null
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

function overviewSortValue({ row, site }, order, now) {
  const switches = site.list?.sysConfig
  switch (order) {
    case 'trafficUsed':
      return switches?.show_tf === false ? null : quotaUsage(row)
    case 'trafficPercent':
      return switches?.show_tf === false ? null : percent(quotaUsage(row), quotaBytes(row.traffic_limit))
    case 'upload':
    case 'download': {
      if (!isOnline(row, now)) return null
      const speed = number(order === 'upload' ? row.net_out_speed : row.net_in_speed)
      return speed !== null && speed >= 0 ? speed : null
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
    if (!device || typeof device !== 'object' || Array.isArray(device)) return []
    const id = typeof device.id === 'number' && Number.isFinite(device.id) ? String(device.id) : fieldText(device.id)
    const name = fieldText(device.name)
    const readings = Object.fromEntries(['info', 'mem_used', 'mem_total', 'sm_clock', 'power'].map(key => {
      const reading = number(device[key])
      return [key, reading !== null && reading >= 0 ? reading : null]
    }))
    if (!name && Object.values(readings).every(reading => reading === null)) return []
    return [{ ...readings, id, key: id || 'index:' + index, label: name || (id ? 'GPU ' + id : 'GPU') }]
  })
}

export function latestReportPatch(row, update, messageTimestamp) {
  if (!Array.isArray(update?.samples)) return null
  const knownTimestamp = epochMillis(row.sample_timestamp ?? row.timestamp) ?? epochMillis(row.last_updated) ?? 0
  const ordered = update.samples.map(sample => {
    const data = sample?.data || sample?.payload || sample?.metrics
    const timestamp = sample?.ts ?? sample?.timestamp ?? data?.sample_timestamp ?? data?.last_updated ??
      data?.timestamp ?? update.ts ?? messageTimestamp
    return { time: epochMillis(timestamp), data }
  }).filter(({ time, data }) => time !== null && time >= knownTimestamp && data && typeof data === 'object')
    .sort((left, right) => left.time - right.time)

  if (!ordered.length) return null
  const patch = {}
  for (const { time, data } of ordered) {
    if (data.load_avg === undefined && typeof data.load === 'string') patch.load_avg = data.load
    for (const field of WS_FIELDS) {
      if (Object.hasOwn(data, field) && data[field] !== undefined) patch[field] = data[field]
    }
    patch.sample_timestamp = time
  }
  const received = epochMillis(update.reportTs ?? update.report_timestamp) ?? epochMillis(messageTimestamp) ?? patch.sample_timestamp
  patch.last_updated = Math.max(received, reportTimestamp(row) ?? 0)
  patch.report_timestamp = patch.last_updated
  return patch
}
