import { isPlainObject } from './config.js'
import { bytes, format, normalizeFlag, number, PROBES, probeName, quotaBytes, timeLabel } from './metrics.js'

export const groups = {
  identity: ['id', 'name', 'server_group', 'region', 'tags', 'os', 'arch', 'kernel_version', 'boot_time', 'ip_v4', 'ip_v6', 'is_hidden', 'sort_order'],
  hardware: ['cpu', 'cpu_cores', 'cpu_info', 'load_avg', 'ram_total', 'ram_used', 'swap_total', 'swap_used', 'disk_total', 'disk_used', 'processes', 'tcp_conn', 'udp_conn'],
  network: ['interface', 'net_in_speed', 'net_out_speed', 'net_rx', 'net_tx', 'net_rx_monthly', 'net_tx_monthly', 'rx_correction', 'tx_correction'],
  billing: ['price', 'currency', 'billing_cycle', 'auto_renewal', 'expire_date', 'traffic_limit', 'traffic_calc_type', 'reset_day', 'traffic_alert_percent', 'traffic_alert_state', 'offline_notify_disabled'],
  probe: ['agent_version', 'collect_interval', 'report_interval', 'wss_report_interval', 'connection_mode', 'ping_mode', 'last_updated', 'timestamp', 'history_partition_id']
}

export const handled = new Set([
  ...Object.values(groups).flat(), 'load', 'disk', 'gpu_info', 'latestReportUpdates', 'sysConfig',
  ...PROBES.flatMap(([id, target]) => ['ping_' + id, 'loss_' + id, target])
])

const capacities = new Set(['ram_total', 'ram_used', 'swap_total', 'swap_used', 'disk_total', 'disk_used'])
const traffic = new Set(['net_rx', 'net_tx', 'net_rx_monthly', 'net_tx_monthly', 'rx_correction', 'tx_correction'])

export function fieldValue(key, value, { locale, t = item => item } = {}) {
  if (value === undefined || value === null) return '—'
  if (capacities.has(key)) return format(value, ' MB', locale)
  if (traffic.has(key)) return bytes(value, '', false, locale)
  if (['net_in_speed', 'net_out_speed', 'read_bps', 'write_bps'].includes(key)) return bytes(value, '/s', false, locale)
  if (['read_iops', 'write_iops'].includes(key)) return format(value, ' ops/s', locale)
  if (['cpu', 'util', 'traffic_alert_percent'].includes(key)) return format(value, '%', locale)
  if (key === 'await_ms') return format(value, ' ms', locale)
  if (key === 'traffic_limit') return bytes(quotaBytes(value), '', false, locale)
  if (key === 'price' && [0, -1].includes(number(value))) return t('free')
  if (['boot_time', 'last_updated', 'timestamp'].includes(key)) return timeLabel(value)
  if (key === 'arch') return format(value, '', locale)
  if (key === 'is_hidden') {
    const flag = normalizeFlag(value)
    return flag === null ? '—' : t(flag ? 'hidden' : 'shown')
  }
  if (['ip_v4', 'ip_v6'].includes(key)) {
    const flag = normalizeFlag(value)
    return flag === null ? '—' : t(flag ? 'reachable' : 'unreachable')
  }
  if (['auto_renewal', 'offline_notify_disabled'].includes(key)) {
    const flag = normalizeFlag(value)
    return flag === null ? '—' : t(flag ? 'enabled' : 'disabled')
  }
  if (key === 'billing_cycle' || key === 'traffic_calc_type') return t(value === 'total' ? 'combined' : value)
  if (['collect_interval', 'report_interval', 'wss_report_interval'].includes(key)) return format(value, ' s', locale)
  if (typeof value === 'object') return JSON.stringify(value)
  return format(value, '', locale)
}

export function buildFieldSets({ server, switches = {}, locale, t = item => item } = {}) {
  if (!isPlainObject(server)) return []
  const hiddenFields = new Set([
    ...(switches.show_tf === false ? [
      'net_rx', 'net_tx', 'net_rx_monthly', 'net_tx_monthly', 'rx_correction', 'tx_correction',
      'traffic_limit', 'traffic_calc_type', 'reset_day', 'traffic_alert_percent', 'traffic_alert_state'
    ] : []),
    ...(switches.show_price === false ? ['price', 'currency', 'billing_cycle'] : []),
    ...(switches.show_expire === false ? ['expire_date', 'auto_renewal'] : [])
  ])
  const result = Object.entries(groups).map(([name, keys]) => [name, keys
    .filter(key => !hiddenFields.has(key) && Object.hasOwn(server, key))
    .map(key => [
      key,
      t(key === 'arch' ? 'architecture' : key === 'ip_v4' ? 'ipv4Only' : key === 'ip_v6' ? 'ipv6Only' : key),
      fieldValue(key, server[key], { locale, t })
    ])])
  if (isPlainObject(server.sysConfig)) {
    result.find(([name]) => name === 'probe')[1].push(
      ...Object.entries(server.sysConfig).map(([key, value]) => ['sysConfig.' + key, t(key), fieldValue(key, value, { locale, t })])
    )
  }
  const targets = PROBES.flatMap(probe => server[probe[1]]
    ? [[probe[1], probeName(probe, switches, locale), fieldValue(probe[1], server[probe[1]], { locale, t })]]
    : [])
  if (targets.length) result.push(['target', targets])
  if (isPlainObject(server.disk)) {
    result.push(['io', Object.entries(server.disk).map(([key, value]) => ['disk.' + key, t(key), fieldValue(key, value, { locale, t })])])
  }
  result.push(['fields', Object.entries(server).filter(([key]) => !handled.has(key))
    .map(([key, value]) => [key, t(key), fieldValue(key, value, { locale, t })])])
  return result
}
