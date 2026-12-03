import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as vueRuntime from 'vue'
import { createApp, createSSRApp } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { createMonitor, MonitorKey } from '../src/composables/useMonitor.js'
import { createBatchBuffer, ReportClockKey, useConnections } from '../src/composables/usePageActivity.js'
import { useThemeSettings } from '../src/composables/useThemeSettings.js'
import { createApi } from '../src/utils/api.js'
import { adminUrl, isPlainObject, normalizeThemeOptions, resolveProbeLimit, SORT_ORDERS } from '../src/utils/config.js'
import { buildFieldSets, fieldValue } from '../src/utils/detailFields.js'
import {
  buildDetailCharts, mergeReadings, reportRows, trendSeries, trendTicks, trendTimeGrid, trendTimeLabel
} from '../src/utils/detailTrends.js'
import { readJsonStorage, writeJsonStorage } from '../src/utils/http.js'
import { useLabels } from '../src/utils/i18n.js'
import { clearLanguagePreference, LANGUAGES, normalizeLanguage, resolveLanguage } from '../src/utils/language.js'
import { openLive, socketUrl, subscribedIds } from '../src/utils/live.js'
import { additionalLabels } from '../src/utils/locales.js'
import {
  bootTrafficUsage, capacityLabel, capacityRows, epochMillis, expiryInfo, expiryText, format, formatDuration, formatFee, gpuDevices,
  isOnline, latestReportPatch, loadAverageText, mergeSwitches, nonNegative, normalizeFlag, overviewStats, probeRows,
  PROBES, probeWindows, sampleMetrics, sampleTimestamp, shareByteUnits, sitesOverviewStats, sortOverviewEntries,
  timeLabel, trafficBreakdown, uptimeDays
} from '../src/utils/metrics.js'
import { osIconUrl } from '../src/utils/osIcon.js'

const base = 'https://test-worker.example'
const instant = Date.parse('2026-11-27T06:30:00Z')

test('language selection uses the stock choices, stored preference, site default, and browser fallback', () => {
  assert.deepEqual(LANGUAGES.map(language => language.code), ['zh', 'zh-TW', 'en', 'ja', 'id', 'fr', 'es'])
  assert.equal(normalizeLanguage(' ZH-tw '), 'zh-TW')
  assert.equal(resolveLanguage('fr', 'zh', ['en-US']), 'fr')
  assert.equal(resolveLanguage('invalid', 'es', ['zh-HK']), 'es')
  assert.equal(resolveLanguage(null, 'auto', ['de', 'zh-Hant-HK', 'en']), 'zh-TW')
  assert.equal(resolveLanguage(null, 'auto', ['in-ID']), 'id')
  assert.equal(resolveLanguage(null, 'auto', ['de']), 'en')
})

test('detail charts place time marks on actual samples and preserve single-point and empty ranges', () => {
  const samples = [24_000, 25_000, 81_000, 251_000, 391_000].map(time => instant + time)
  assert.deepEqual(trendTimeGrid(samples, 345, 44, 0.167), [
    { time: samples[0], position: 0, align: 'start' },
    { time: samples[1], position: .25, align: 'center' },
    { time: samples[2], position: .5, align: 'center' },
    { time: samples[3], position: .75, align: 'center' },
    { time: samples[4], position: 1, align: 'end' }
  ])
  assert.deepEqual(trendTimeGrid(samples, 95, 44, 1), [{ time: samples[2], position: .5, align: 'center' }])
  assert.deepEqual(trendTimeGrid([instant], 345, 44, 24), [{ time: instant, position: .5, align: 'center' }])
  assert.deepEqual(trendTimeGrid([], 345, 44, 24), [])

  const dense = Array.from({ length: 120 }, (_, index) => instant + 5000 * index)
  const short = trendTimeGrid(dense, 1800, 44, 1)
  const long = trendTimeGrid(dense, 1800, 66, 24)
  assert.equal(short.length, 8)
  assert.equal(long.length, 12)
  assert.ok(trendTimeGrid(dense, 245, 66, 24).length < long.length)
  for (const tick of long) assert.equal(tick.time, dense[Math.round(tick.position * (dense.length - 1))])

  const date = new Date(2026, 0, 2, 3, 4, 5).getTime()
  assert.equal(trendTimeLabel(date, 0.167), '03:04:05')
  assert.equal(trendTimeLabel(date, 3), '03:04')
  assert.equal(trendTimeLabel(date, 6), '01-02 03:04')
})

test('GPU data accepts arrays and history JSON, preserves zero readings, and omits placeholders', () => {
  const devices = [{ id: 0, name: 'Test GPU', info: '0', mem_total: '2048', power: false }, { id: 1 }]
  const [gpu] = gpuDevices(devices)
  assert.equal(gpu.id, '0')
  assert.equal(gpu.info, 0)
  assert.equal(gpu.mem_total, 2048)
  assert.equal(gpu.power, null)
  assert.deepEqual(gpuDevices(JSON.stringify(devices)), [gpu])
  assert.deepEqual(gpuDevices('[{}, {"info":-1}]'), [])
  assert.deepEqual(gpuDevices('unavailable'), [])
})

test('detail trends retain each reported sample and merge it with stored history at the same timestamp', () => {
  const rows = reportRows({ samples: [
    { ts: instant, data: { ping_ct: 0, cpu: 11 } },
    { ts: instant + 1000, metrics: { cpu: 42, ping_ct: false } },
    { ts: instant + 2000, payload: { ping_ct: null } },
    { ts: instant + 2500, data: { ping_ct: -1 } },
    { timestamp: instant + 3000, data: { cpu: 38 } },
    { ts: 'invalid', data: { cpu: 95 } }
  ] })
  const merged = mergeReadings([{ timestamp: instant, loss_ct: 2, cpu: 9 }], rows, instant, instant + 3000)
  const latency = trendSeries('Telecom', row => row.ping_ct, merged, { ping_ct: 0 }, { probe: true })
  const negativeCurrent = trendSeries('Telecom', row => row.ping_ct, merged, { ping_ct: -1 }, { probe: true })
  const cpu = trendSeries('CPU', row => row.cpu, merged, { cpu: 38 })
  assert.equal(merged[0].loss_ct, 2)
  assert.deepEqual(latency.points, [[instant, 0], [instant + 2000, null], [instant + 2500, null]])
  assert.equal(latency.current, 0)
  assert.equal(negativeCurrent.current, null)
  assert.deepEqual(cpu.points.map(([, value]) => value), [11, 42, 38])
  assert.deepEqual(trendTicks([cpu], 100), [100, 75, 50, 25, 0])
  assert.ok(trendTicks([cpu], null, true)[0] >= 42)
})

function fixture({ publicSite = true, turnstile = false, authenticated = false } = {}) {
  const recorded = []
  const saved = new Map(authenticated ? [['jwt_token', 'fixture-jwt']] : [])
  const storage = {
    getItem: key => saved.get(key),
    setItem: (key, data) => saved.set(key, data),
    removeItem: key => saved.delete(key)
  }
  let credentials = 'fixture-verified'
  let challenges = 0
  let unauthorized = 0
  const options = {
    storage,
    now: () => instant,
    async onChallenge(challenge) {
      challenges += 1
      await challenge.verify('fixture-token')
    },
    onUnauthorized() { unauthorized += 1 },
    async fetcher(url, request) {
      recorded.push({ url, ...request })
      const { headers } = request
      const auth = headers.Authorization === 'Bearer fixture-jwt'
      if (url.pathname === '/api/config') {
        if (headers['X-Turnstile-Token'] === 'fixture-token') {
          assert(turnstile)
          return Response.json({ verified: true, turnstile_verified: credentials })
        }
        return Response.json({
          is_public: publicSite, authorization: auth, turnstile_enabled: turnstile,
          turnstile_site_key: turnstile ? 'fixture-key' : ''
        })
      }
      if ((!publicSite || request.method === 'POST') && !auth) {
        return Response.json({ error: 'unauthorized' }, { status: 401 })
      }
      if (turnstile && headers['X-Turnstile-Verified'] !== credentials) {
        return Response.json({ error: 'turnstile' }, { status: 403 })
      }
      if (url.pathname === '/api/servers') return Response.json({ servers: [] })
      if (url.pathname === '/api/server') return Response.json({ id: url.searchParams.get('id') })
      if (url.pathname === '/api/history/all') return Response.json([])
      if (url.pathname === '/api/theme_options') {
        return Response.json({ success: true, theme_options: JSON.parse(request.body).theme_options })
      }
      throw new Error('Unexpected route')
    }
  }
  return {
    recorded, storage, newClient: () => createApi(base, options),
    rotateCredential() { credentials = 'fixture-verified-new' },
    challengeCount: () => challenges,
    unauthorizedCount: () => unauthorized
  }
}

test('public sites use one bootstrap request and anonymous headers', async () => {
  const server = fixture()
  const api = server.newClient()
  await Promise.all([api.getConfig(), api.getConfig(), api.servers()])
  await api.server('sg-01')
  await api.history('sg-01', 0.167)
  assert.deepEqual(server.recorded.map(({ url }) => url.pathname), [
    '/api/config', '/api/servers', '/api/server', '/api/history/all'
  ])
  assert.equal(server.recorded.at(-1).url.searchParams.get('hours'), '0.167')
  assert(server.recorded.every(({ headers }) => Object.keys(headers).length === 1))
})

test('public Turnstile exchange is shared by concurrent callers and survives a new page', async () => {
  const server = fixture({ turnstile: true })
  const api = server.newClient()
  await Promise.all([api.servers(), api.server('sg-01'), api.history('sg-01', 0.167)])
  assert.equal(server.challengeCount(), 1)
  assert.equal(server.recorded.filter(({ url }) => url.pathname === '/api/config').length, 2)
  assert.equal(server.recorded.filter(({ headers }) => headers['X-Turnstile-Token']).length, 1)
  assert(server.recorded.slice(2).every(({ headers }) => headers['X-Turnstile-Verified'] === 'fixture-verified'))
  const page = server.newClient()
  await page.servers()
  assert.equal(server.challengeCount(), 1)
  assert.equal(server.recorded.filter(({ url }) => url.pathname === '/api/config').length, 3)
})

test('private sites require login and retain the official admin route', async () => {
  const guest = fixture({ publicSite: false })
  await assert.rejects(guest.newClient().servers(), { status: 401 })
  assert.equal(guest.unauthorizedCount(), 1)
  assert.equal(guest.recorded.length, 1)
  const member = fixture({ publicSite: false, authenticated: true })
  await member.newClient().servers()
  assert.equal(member.recorded.at(-1).headers.Authorization, 'Bearer fixture-jwt')
  assert.equal(adminUrl(base, base), '/admin#/admin')
  assert.equal(socketUrl(base, 'all', 'fixture-jwt', base).searchParams.has('token'), false)
  assert.equal(socketUrl(base, 'sg-01', 'fixture-jwt', 'https://theme.example').searchParams.get('token'), 'fixture-jwt')
})

test('private Turnstile uses both credentials, recovers once after a stale credential, and saves only theme options', async () => {
  const server = fixture({ publicSite: false, authenticated: true, turnstile: true })
  const api = server.newClient()
  await api.servers()
  server.rotateCredential()
  await api.history('sg-01', 0.167)
  assert.deepEqual(normalizeThemeOptions({}), { sort_order: 'default', three_net_panel_count: 'default', show_admin_link: true })
  assert.equal(normalizeThemeOptions({ sort_order: 'upload' }).sort_order, 'upload')
  assert.equal(normalizeThemeOptions({ sort_order: 'unknown' }).sort_order, 'default')
  assert.equal(normalizeThemeOptions({ three_net_panel_count: 'auto' }).three_net_panel_count, 'default')
  assert.equal(normalizeThemeOptions({ three_net_panel_count: 0 }).three_net_panel_count, 0)
  assert.equal(normalizeThemeOptions({ three_net_panel_count: 5 }).three_net_panel_count, 5)
  assert.equal(normalizeThemeOptions({ three_net_panel_count: 9 }).three_net_panel_count, 'default')
  assert.equal(resolveProbeLimit({ show_three_net_details: false, three_net_panel_count: 6 }, { three_net_panel_count: 3 }), 0)
  assert.equal(resolveProbeLimit({ show_three_net_details: true, three_net_panel_count: 4 }, { three_net_panel_count: 'default' }), 4)
  assert.equal(resolveProbeLimit({ show_three_net_details: true }, { three_net_panel_count: 'default' }), 8)
  assert.equal(resolveProbeLimit({ show_three_net_details: true, three_net_panel_count: 4 }, { three_net_panel_count: 2 }), 2)
  assert.equal(resolveProbeLimit({ show_three_net_details: true, three_net_panel_count: 4 }, { three_net_panel_count: 0 }), 0)
  const draft = normalizeThemeOptions({ sort_order: 'download', three_net_panel_count: 5, show_admin_link: false, accent: 'blue' })
  assert.equal(draft.accent, 'blue')
  assert.deepEqual(await api.saveThemeOptions(draft), draft)
  assert.equal(server.challengeCount(), 2)
  assert.deepEqual(JSON.parse(server.recorded.at(-1).body), { theme_options: draft })
  assert.equal(server.recorded.at(-1).headers['X-Turnstile-Verified'], 'fixture-verified-new')
  assert.equal(server.recorded.at(-1).headers.Authorization, 'Bearer fixture-jwt')
  await assert.rejects(api.saveThemeOptions([]), TypeError)
  await assert.rejects(api.history('sg-01', 3), /range/)
})

test('an unauthorized response clears the stored token without a reload', async () => {
  const server = fixture({ authenticated: true })
  const api = server.newClient()
  await api.getConfig()
  server.storage.setItem('jwt_token', 'stale')
  await assert.rejects(api.saveThemeOptions({}), { status: 401 })
  assert.equal(server.storage.getItem('jwt_token'), undefined)
  assert.equal(server.unauthorizedCount(), 1)
})

test('incremental batches retain report fields and distinguish unavailable, timeout and zero', () => {
  const row = { timestamp: instant - 1, last_updated: instant + 1000 }
  const patch = latestReportPatch(row, { reportTs: instant + 3000, samples: [
    { ts: instant + 2000, payload: { cpu: 21, ram_used: 100 } },
    { ts: instant, metrics: { cpu: 15, disk: { write_bps: 1 }, loss_ct: 0, ping_ct: null, ping_cu: false } }
  ] })
  assert.deepEqual(patch, {
    cpu: 21, disk: { write_bps: 1 }, ping_ct: null, ping_cu: false, loss_ct: 0,
    sample_timestamp: instant + 2000, probe_timestamp: instant, last_updated: instant + 3000, report_timestamp: instant + 3000, ram_used: 100
  })
  assert.equal(latestReportPatch(patch, { samples: [{ ts: instant, data: { cpu: 99 } }] }), null)
  const next = latestReportPatch(patch, { samples: [{ data: { sample_timestamp: instant + 2500, cpu: 0, load: '0 0 0', price: '10', unknown_extra: 'ignored' } }] }, instant + 301_000)
  assert.deepEqual(next, { cpu: 0, load_avg: '0 0 0', price: '10', sample_timestamp: instant + 2500, last_updated: instant + 301_000, report_timestamp: instant + 301_000 })
  assert.equal('ping' in next, false)
  assert.equal('loss' in next, false)
  assert.equal(isOnline(next, instant + 304_000), true)

  const windowed = latestReportPatch(
    {
      last_updated: instant,
      ping: [{ ts: instant - 2000, ct: 10 }, { ts: instant - 1000, ct: 11 }],
      loss: [{ ts: instant - 2000, ct: 0 }]
    },
    {
      samples: [
        { ts: instant + 1000, data: { ping_ct: 14, loss_ct: 0 } },
        { ts: instant + 2000, data: { ping_ct: 16, loss_ct: 5 } },
        { ts: instant + 2000, data: { ping_cu: 25 } }
      ]
    },
    instant + 2000,
    { windowPoints: 3 }
  )
  assert.deepEqual(windowed.ping, [
    { ts: instant - 1000, ct: 11 },
    { ts: instant + 1000, ct: 14 },
    { ts: instant + 2000, ct: 16, cu: 25 }
  ])
  assert.deepEqual(windowed.loss, [
    { ts: instant - 2000, ct: 0 },
    { ts: instant + 1000, ct: 0 },
    { ts: instant + 2000, ct: 5 }
  ])
  const rows = probeRows(patch, {}, '超时', 'zh')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].delay, '超时')
  assert.equal(rows[0].lossRate, '0%')
  assert(!capacityRows({ swap_total: 0, swap_used: 0 }).some(row => row[0] === 'swap'))
  assert(capacityRows({ swap_total: 1024, swap_used: 0 }).some(row => row[0] === 'swap'))
  const quota = { traffic_limit: '1', traffic_calc_type: 'total', net_rx_monthly: 0 }
  assert.deepEqual(capacityRows(quota).at(-1), ['traffic', null, 1024 ** 3, 1])
  assert.deepEqual(capacityRows({ ...quota, net_tx_monthly: 0 }).at(-1), ['traffic', 0, 1024 ** 3, 1])
  assert.equal(capacityLabel(null, null, 1), '')
  assert.equal(capacityLabel(null, 1024, 1), '1 KiB')
  assert.equal(capacityLabel(0, 1024, 1), '0 B / 1 KiB')
  assert.deepEqual(expiryInfo('2027-01-12', new Date(2026, 10, 27, 12)), { date: '2027-01-12', days: 46 })
  assert.equal(expiryInfo('2027-02-30'), null)
})

test('overview counts online stacks separately and sums reported rates and visible traffic', () => {
  const visible = { list: { sysConfig: { show_tf: true } } }
  const hidden = { list: { sysConfig: { show_tf: false } } }
  const entries = [
    { site: visible, row: { last_updated: instant, ip_v4: '1', ip_v6: '1', net_in_speed: '256', net_out_speed: 0, net_rx: 90, net_tx: 10, net_rx_monthly: 120 } },
    { site: visible, row: { last_updated: instant, ip_v4: '1', ip_v6: '0', net_in_speed: null, net_out_speed: 12, net_rx: 0, net_tx: -1, net_tx_monthly: 0 } },
    { site: hidden, row: { last_updated: instant, ip_v4: '0', ip_v6: '1', net_in_speed: 50, net_out_speed: -2, net_rx: 1000, net_tx_monthly: 1000 } },
    { site: visible, row: { last_updated: instant - 300_000, ip_v4: '1', net_in_speed: 999, net_out_speed: 999, net_rx: 40, net_tx_monthly: 30 } }
  ]
  assert.deepEqual(overviewStats(entries, instant), {
    total: 4, online: 3, ipv4Only: 1, ipv6Only: 1, dualStack: 1,
    download: 306, upload: 12, bootTraffic: { download: 130, upload: 10 }, periodTraffic: { download: 120, upload: 30 }
  })
  const missing = overviewStats([{ site: visible, row: { last_updated: instant } }], instant)
  assert.equal(missing.download, null)
  assert.deepEqual(missing.bootTraffic, { download: null, upload: null })
  assert.deepEqual(missing.periodTraffic, { download: null, upload: null })
  assert.equal(overviewStats(entries, instant + 300_000).download, 0)
})

test('sitesOverviewStats prefers server stats for node counts and falls back to global rates and traffic when needed', () => {
  const singleWithStats = [{
    list: {
      sysConfig: { show_tf: true },
      stats: { total: 10, online: 7, offline: 3, globalSpeedIn: 900, globalSpeedOut: 400, globalNetRx: 5000, globalNetTx: 2500 },
      servers: [
        { last_updated: instant, ip_v4: '1', ip_v6: '1', net_in_speed: 256, net_out_speed: 64, net_rx: 1200, net_tx: 300, net_rx_monthly: 50, net_tx_monthly: 10 }
      ]
    }
  }]
  assert.deepEqual(sitesOverviewStats(singleWithStats, instant), {
    total: 10, online: 7, offline: 3, ipv4Only: 0, ipv6Only: 0, dualStack: 1,
    download: 256, upload: 64, bootTraffic: { download: 1200, upload: 300 }, periodTraffic: { download: 50, upload: 10 }
  })

  const fallbackCountsAndGlobals = [
    {
      list: {
        sysConfig: { show_tf: true },
        stats: { total: 5, online: 4, globalSpeedIn: 800, globalSpeedOut: 200, globalNetRx: 4000, globalNetTx: 1000 },
        servers: []
      }
    },
    {
      list: {
        sysConfig: { show_tf: false },
        servers: [
          { last_updated: instant, ip_v4: '1', net_in_speed: 100, net_out_speed: 50, net_rx: 9999, net_tx: 9999 },
          { last_updated: instant - 300_000, ip_v6: '1' }
        ]
      }
    }
  ]
  assert.deepEqual(sitesOverviewStats(fallbackCountsAndGlobals, instant), {
    total: 7, online: 5, offline: 2, ipv4Only: 1, ipv6Only: 0, dualStack: 0,
    download: 900, upload: 250, bootTraffic: { download: 4000, upload: 1000 }, periodTraffic: { download: null, upload: null }
  })

  const deltaTracked = [{
    list: {
      sysConfig: { show_tf: true },
      initialOnline: 1,
      stats: { total: 10, online: 7, offline: 3, globalSpeedIn: 900, globalSpeedOut: 400 },
      servers: [
        { last_updated: instant, ip_v4: '1', net_in_speed: 256, net_out_speed: 64 },
        { last_updated: instant - 300_000, ip_v4: '1' }
      ]
    }
  }]
  assert.deepEqual(sitesOverviewStats(deltaTracked, instant), {
    total: 10, online: 7, offline: 3, ipv4Only: 1, ipv6Only: 0, dualStack: 0,
    download: 256, upload: 64, bootTraffic: { download: null, upload: null }, periodTraffic: { download: null, upload: null }
  })
  assert.deepEqual(sitesOverviewStats(deltaTracked, instant + 300_000), {
    total: 10, online: 6, offline: 4, ipv4Only: 0, ipv6Only: 0, dualStack: 0,
    download: 900, upload: 400, bootTraffic: { download: null, upload: null }, periodTraffic: { download: null, upload: null }
  })
  deltaTracked[0].list.servers[1].last_updated = instant + 290_000
  deltaTracked[0].list.servers[0].last_updated = instant + 290_000
  assert.deepEqual(sitesOverviewStats(deltaTracked, instant + 300_000).online, 8)
  assert.deepEqual(sitesOverviewStats(deltaTracked, instant + 300_000).offline, 2)
})

test('overview traffic rows retain measured usage without a configured quota', () => {
  const usage = { net_rx_monthly: 2048, net_tx_monthly: '512' }
  for (const [type, used] of [['total', 2560], ['dl', 2048], ['ul', 512], ['max', 2048]]) {
    assert.deepEqual(capacityRows({ ...usage, traffic_limit: '0', traffic_calc_type: type }).at(-1), ['traffic', used, null, 1])
  }
  assert.deepEqual(capacityRows({ net_rx_monthly: 0, net_tx_monthly: 0 }).at(-1), ['traffic', 0, null, 1])
  assert.equal(capacityRows({ traffic_limit: '', net_rx_monthly: 2048 }).some(([key]) => key === 'traffic'), false)
  assert.equal(capacityRows({ traffic_calc_type: 'dl', net_rx_monthly: -1 }).some(([key]) => key === 'traffic'), false)
  const bootOnly = { net_rx: '1024', net_tx: 512, traffic_calc_type: 'dl' }
  assert.equal(bootTrafficUsage(bootOnly), 1536)
  assert.deepEqual(capacityRows(bootOnly).at(-1), ['traffic', null, null, 1])
  assert.equal(bootTrafficUsage({ net_rx: 450, net_tx: null }), null)
})

test('capacity readings show a shared byte unit after consecutive values', () => {
  assert.deepEqual(shareByteUnits(['474 GiB', '162 GiB', '500 GiB']), ['474', '162', '500 GiB'])
  assert.deepEqual(shareByteUnits(['474 GiB', '162 GiB', '1 TiB']), ['474', '162 GiB', '1 TiB'])
  assert.deepEqual(shareByteUnits(['2 TiB', '162 GiB', '3 TiB']), ['2 TiB', '162 GiB', '3 TiB'])
  assert.deepEqual(shareByteUnits(['0 B', '512 B', '∞']), ['0', '512 B', '∞'])
  assert.deepEqual(shareByteUnits(['∞']), ['∞'])
  assert.equal(capacityLabel(2560, 4096, 1), '2.5 / 4 KiB')
})

test('displayed traffic totals add up in the same unit and keep reported zeroes', () => {
  assert.deepEqual(trafficBreakdown({ download: 896, upload: 384 }), {
    download: 0.88, upload: 0.38, total: 1.26, unit: 'KiB'
  })
  assert.deepEqual(trafficBreakdown({ download: 1029, upload: 1029 }), {
    download: 1, upload: 1, total: 2, unit: 'KiB'
  })
  assert.deepEqual(trafficBreakdown({ download: 40, upload: 0 }), { download: 40, upload: 0, total: 40, unit: 'B' })
  assert.equal(trafficBreakdown({ download: 40, upload: null }), null)
})

test('overview sorting uses visible billing metrics, fresh speeds and valid expiry dates', () => {
  const GiB = 1024 ** 3
  const site = { list: { sysConfig: {} } }
  const hidden = { list: { sysConfig: { show_tf: false, show_expire: false } } }
  const entries = [
    { site, row: { id: 'offline', last_updated: instant - 300_000, net_in_speed: 999, net_out_speed: 999,
      net_rx_monthly: 0, net_tx_monthly: 0, expire_date: '2027-02-30' } },
    { site: hidden, row: { id: 'hidden', last_updated: instant, net_in_speed: 0, net_out_speed: 0,
      net_rx_monthly: 100 * GiB, net_tx_monthly: 0, traffic_limit: 1, expire_date: '2026-11-28' } },
    { site, row: { id: 'first', last_updated: instant, net_in_speed: 100, net_out_speed: 25,
      net_rx_monthly: GiB / 2, net_tx_monthly: 8 * GiB, traffic_limit: 1, traffic_calc_type: 'dl', expire_date: '2027-01-02' } },
    { site, row: { id: 'second', last_updated: instant, net_in_speed: 25, net_out_speed: 100,
      net_rx_monthly: GiB, net_tx_monthly: GiB / 3, traffic_limit: 10, traffic_calc_type: 'max', expire_date: '2026-12-12' } },
    { site, row: { id: 'unknown', last_updated: instant } }
  ]
  const ids = order => sortOverviewEntries(entries, order, instant).map(({ row }) => row.id)
  assert.deepEqual(ids('trafficUsed'), ['second', 'first', 'offline', 'hidden', 'unknown'])
  assert.deepEqual(ids('trafficPercent'), ['first', 'second', 'offline', 'hidden', 'unknown'])
  assert.deepEqual(ids('upload'), ['second', 'first', 'hidden', 'offline', 'unknown'])
  assert.deepEqual(ids('download'), ['first', 'second', 'hidden', 'offline', 'unknown'])
  assert.deepEqual(ids('expiry'), ['second', 'first', 'offline', 'hidden', 'unknown'])
  assert.deepEqual(ids('default'), ['hidden', 'first', 'second', 'unknown', 'offline'])
})

test('overview probe windows keep real timestamps, gaps, live scalars, and zero readings', () => {
  const later = instant + 420_000
  const latest = instant + 720_000
  const windows = probeWindows([
    { ts: latest, ct: 60.125, cu: 26, node_1: -1 },
    { ts: instant / 1000, ct: 0, cu: 25 },
    { timestamp: later, ct: null },
    { ts: latest + 1, ct: null },
    { ts: 'unreported', ct: 9999 }
  ], [
    { ts: instant, ct: 0 }, { ts: later, ct: 100, bd: 0 },
    { ts: latest, ct: 20.025, cu: false, bd: 0, node_1: 101 }
  ], { hours: 2, points: 20 })
  const rows = probeRows({ ping_ct: 8, loss_ct: 0, ping_cu: 30, ping_cm: 0, loss_cm: 0,
    ping_bd: 12, loss_node_1: false, ping_node_2: 0.45, loss_node_2: 0,
    ping_node_3: -1, loss_node_3: 0, ping_node_4: null, loss_node_4: -1 }, {}, 'Timeout', 'en', false, windows)
  assert.deepEqual(rows.map(row => row.id), ['ct', 'cm', 'bd', 'node_2', 'node_3', 'node_4'])
  const [ct, cm, bd, node2, node3, node4] = rows
  assert.equal(ct.delay, '8 ms')
  assert.equal(ct.lossRate, '0%')
  assert.equal(ct.delayFromWindow, false)
  assert.equal(ct.lossAveraged, false)
  assert.deepEqual(ct.trend.delay.points, [{ time: instant, value: 0 }, { time: later, value: null }, { time: latest, value: 60.125 }, { time: latest + 1, value: null }])
  assert.equal(ct.trend.bucketCount, 20)
  assert.deepEqual([cm.delay, cm.delayTimeout, cm.lossRate, cm.trend], ['0 ms', false, '0%', null])
  assert.deepEqual([bd.delayFromWindow, bd.lossAveraged, bd.delay, bd.lossRate], [false, false, '12 ms', '0%'])
  assert.deepEqual([node2.delay, node2.delayTimeout, node2.lossRate], ['0.45 ms', false, '0%'])
  assert.deepEqual([node3.delay, node3.delayTimeout, node3.lossRate], ['Timeout', true, '0%'])
  assert.deepEqual([node4.delay, node4.delayTimeout, node4.lossRate, node4.lossTimeout], ['Timeout', true, 'Timeout', true])
  assert.equal(probeWindows([], [], {}), null)

  const windowFallback = probeRows({ ping_cu: false, loss_cu: false }, {}, 'Timeout', 'en', false, windows)
  assert.equal(windowFallback.length, 2)
  assert.equal(windowFallback[0].delay, 'Timeout')
  assert.equal(windowFallback[0].delayTimeout, true)
  assert.equal(windowFallback[0].delayFromWindow, true)
  assert.equal(windowFallback[0].lossRate, '20.03%')

  const capped = probeWindows([
    { ts: instant, ct: 10 }, { ts: instant + 1000, ct: 20 }, { ts: instant + 2000, ct: 30 }
  ], [], { points: 2 })
  assert.deepEqual(capped.get('ct').delay.points, [
    { time: instant + 1000, value: 20 },
    { time: instant + 2000, value: 30 }
  ])
  assert.equal(capped.get('ct').delay.latest, 30)
  assert.equal(probeRows({ ping_ct: 8, loss_ct: 0 }, {}, 'Timeout', 'en')[0].trend, null)
})

test('probe names localize standard carriers and honor custom labels', () => {
  const server = { ping_ct: 8, ping_cu: 30, ping_cm: 12, ping_bd: 22, ping_node_1: 20 }
  const config = {
    custom_ct_name: '电信', custom_cu_name: '中国联通', custom_cm_name: '中國移動',
    custom_bd_name: 'Transit BGP', node_1_name: '新加坡专线'
  }
  const names = (settings, locale) => probeRows(server, settings, '', locale).map(row => row.name)
  for (const [locale, expected] of Object.entries({
    zh: ['电信', '联通', '移动'],
    'zh-TW': ['電信', '聯通', '移動'],
    en: ['Telecom', 'Unicom', 'Mobile'],
    ja: ['テレコム', 'ユニコム', 'モバイル'],
    id: ['Telekom', 'Unicom', 'Seluler'],
    fr: ['Télécom', 'Unicom', 'Mobile'],
    es: ['Telecom', 'Unicom', 'Móvil']
  })) {
    assert.deepEqual(names(config, locale), [...expected, 'Transit BGP', '新加坡专线'])
  }
  assert.deepEqual(names({}, 'en'), ['Telecom', 'Unicom', 'Mobile', 'BGP', 'Node 1'])
  assert.equal(names({ ...config, custom_ct_name: '  China  Telecom  ' }, 'zh')[0], '电信')
  assert.equal(names({ ...config, custom_ct_name: '电信 CN2' }, 'en')[0], '电信 CN2')
})

test('uptime uses completed 24-hour periods and requires a valid interval', () => {
  const day = 86_400_000
  assert.equal(uptimeDays(instant, instant + day - 1), 0)
  assert.equal(uptimeDays(instant, instant + day), 1)
  assert.equal(uptimeDays(instant, instant + 11 * day + 5000), 11)
  assert.equal(uptimeDays(instant, instant - 1000), null)
  assert.equal(uptimeDays(instant, null), null)
  assert.equal(uptimeDays(null, instant), null)
})

test('OS logos use the reporting Worker and published asset names', () => {
  assert.equal(osIconUrl('openSUSE Leap 15.6', base), base + '/os-icons/os-openSUSE.svg')
  assert.equal(osIconUrl('Kali GNU/Linux', base), base + '/os-icons/os-kail.svg')
  assert.equal(osIconUrl('Proxmox VE (Debian GNU/Linux)', base), base + '/os-icons/os-proxmox.ico')
  assert.equal(osIconUrl('  ', base), '')
})

test('WS subscriptions use the IDs of one origin, and detail omits the all subscription command', () => {
  class Socket extends EventTarget {
    static connections = []
    constructor(url) {
      super()
      this.url = url
      this.sent = []
      Socket.connections.push(this)
    }
    send(data) { this.sent.push(JSON.parse(data)) }
    close() { this.closed = true }
  }
  const init = { base, pageOrigin: base, Socket, jwt: () => '', timeoutMinutes: 0, onBatch() {}, onStatus() {}, onTimeout() {} }
  const stopList = openLive({ ...init, scope: 'all', ids: subscribedIds([{ id: 'sg-01' }, { id: 'bad/id' }, { id: 'sg-01' }]) })
  const stopDetail = openLive({ ...init, scope: 'sg-01' })
  const [list, detail] = Socket.connections
  list.dispatchEvent(new Event('open'))
  detail.dispatchEvent(new Event('open'))
  assert.deepEqual(list.sent, [{ type: 'subscribe', scope: 'all', ids: ['sg-01'] }])
  assert.equal(detail.url.searchParams.get('subscribe'), 'sg-01')
  assert.equal(detail.sent.length, 0)
  stopList()
  stopDetail()
  assert(list.closed && detail.closed)
})

test('WS timeout pauses explicitly and reconnect delay doubles on unexpected closes', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const connections = []
  class Socket extends EventTarget {
    constructor() { super(); connections.push(this) }
    close(...args) { this.closed = true; this.closeArgs = args; this.dispatchEvent(new Event('close')) }
  }
  let prompted = 0
  const common = {
    base, pageOrigin: base, Socket, scope: 'sg-01', jwt: () => '',
    onBatch() {}, onStatus() {}, onTimeout() { prompted += 1 }
  }
  const stop = openLive({ ...common, timeoutMinutes: 1 })
  connections[0].dispatchEvent(new Event('open'))
  t.mock.timers.tick(59_999)
  assert.equal(prompted, 0)
  assert.equal(connections[0].closed, undefined)
  t.mock.timers.tick(1)
  assert.equal(prompted, 1)
  assert.equal(connections[0].closed, true)
  assert.deepEqual(connections[0].closeArgs, [1000, 'connection lifetime exceeded'])
  t.mock.timers.tick(60_000)
  assert.equal(connections.length, 1)
  stop()

  const retry = openLive({ ...common, timeoutMinutes: 0 })
  connections.at(-1).dispatchEvent(new Event('open'))
  t.mock.timers.tick(60_000)
  assert.equal(prompted, 1)
  assert.equal(connections.at(-1).closed, undefined)
  connections.at(-1).dispatchEvent(new Event('close'))
  t.mock.timers.tick(999)
  assert.equal(connections.length, 2)
  t.mock.timers.tick(1)
  assert.equal(connections.length, 3)
  connections.at(-1).dispatchEvent(new Event('close'))
  t.mock.timers.tick(1999)
  assert.equal(connections.length, 3)
  t.mock.timers.tick(1)
  assert.equal(connections.length, 4)
  retry()

  const fractional = openLive({ ...common, timeoutMinutes: 0.5 })
  connections.at(-1).dispatchEvent(new Event('open'))
  t.mock.timers.tick(29_999)
  assert.equal(prompted, 1)
  t.mock.timers.tick(1)
  assert.equal(prompted, 2)
  assert.equal(connections.at(-1).closed, true)
  fractional()

  for (const invalid of ['', null, NaN, -1, true, 1441]) {
    const unlimited = openLive({ ...common, timeoutMinutes: invalid })
    connections.at(-1).dispatchEvent(new Event('open'))
    t.mock.timers.tick(120_000)
    assert.equal(prompted, 2)
    assert.equal(connections.at(-1).closed, undefined)
    unlimited()
  }
})

test('shared formatting, flag, switch, and sample extraction helpers behave consistently', () => {
  assert.equal(nonNegative(-1), null)
  assert.equal(nonNegative('0'), 0)
  assert.equal(nonNegative(120, 100), 100)

  assert.equal(normalizeFlag('1'), true)
  assert.equal(normalizeFlag(1), true)
  assert.equal(normalizeFlag(true), true)
  assert.equal(normalizeFlag('0'), false)
  assert.equal(normalizeFlag(0), false)
  assert.equal(normalizeFlag(false), false)
  assert.equal(normalizeFlag(''), null)
  assert.equal(normalizeFlag(null), null)

  assert.deepEqual(
    mergeSwitches({ config: { a: 1, b: 1 }, list: { sysConfig: { b: 3 } } }, { sysConfig: { b: 2, c: 2 } }),
    { a: 1, b: 3, c: 2 }
  )

  const translate = (key, values = {}) => key + (values.days !== undefined ? ':' + values.days : '')
  assert.equal(expiryText({ days: 0 }, translate), 'expiresToday')
  assert.equal(expiryText({ days: 5 }, translate), 'daysLeft:5')
  assert.equal(expiryText({ days: -2 }, translate), 'daysPast:2')
  assert.equal(expiryText(null, translate), '')

  const cycle = value => value
  assert.equal(formatFee({ price: 0 }, {}, translate, cycle), 'free')
  assert.equal(formatFee({ price: -1 }, {}, translate, cycle), 'free')
  assert.equal(formatFee({ price: 12.5, currency: ' $ ', billing_cycle: ' month ' }, {}, translate, cycle, 'en'), '$ 12.5 / month')
  assert.equal(formatFee({ price: 12.5 }, { show_price: false }, translate, cycle), '')

  assert.equal(format(12.5, '', 'en'), '12.5')
  assert.equal(format(12.5, '', 'fr'), '12,5')

  assert.equal(sampleMetrics({ payload: [] }), null)
  const payload = { cpu: 10, sample_timestamp: instant }
  assert.deepEqual(sampleMetrics({ payload }), payload)
  assert.equal(sampleTimestamp({ ts: instant + 500 }, payload, instant), instant + 500)
  assert.equal(sampleTimestamp({}, payload, instant + 100), instant)
})

test('only startup and a confirmed timeout refresh cover the page while connecting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => { delete globalThis.window; delete globalThis.document })
  globalThis.window = { location: { origin: base } }
  globalThis.document = { hidden: false }
  const sockets = []
  t.mock.method(globalThis, 'WebSocket', function () {
    const socket = new EventTarget()
    socket.close = () => socket.dispatchEvent(new Event('close'))
    sockets.push(socket)
    return socket
  })
  const monitor = createMonitor({ bases: [base] })
  const page = createApp({}).provide(MonitorKey, monitor).runWithContext(useConnections)
  const site = monitor.sites[0]
  site.config = { frontend_ws_timeout_minutes: 1 }
  const showLoader = () => monitor.showStartup.value
  const subscribe = (retry = false) => page.connect(site, 'sg-01', [], () => {}, retry)

  page.prepare(site)
  subscribe()
  page.showSnapshot()
  t.mock.timers.tick(5000)
  assert.equal(showLoader(), true)
  sockets[0].dispatchEvent(new Event('open'))
  assert.equal(showLoader(), false)
  monitor.startup.presented = true
  sockets[0].close()
  assert.equal(showLoader(), false)
  t.mock.timers.tick(1000)
  assert.equal(showLoader(), false)
  sockets[1].dispatchEvent(new Event('open'))
  assert.equal(showLoader(), false)
  t.mock.timers.tick(60_000)
  assert.equal(page.timeoutSite.value, site)
  assert.equal(showLoader(), false)
  const snapshot = Promise.withResolvers()
  let refreshes = 0
  const renewed = page.refreshTimedOut(site, () => { refreshes++; return snapshot.promise })
  assert.equal(refreshes, 1)
  assert.equal(showLoader(), true)
  assert.equal(page.timeoutSite.value, undefined)
  assert.equal(sockets.length, 2)
  assert.equal(await page.refreshTimedOut(site, () => assert.fail('duplicate refresh')), false)
  snapshot.resolve()
  assert.equal(await renewed, true)
  subscribe()
  assert.equal(showLoader(), true)
  sockets[2].dispatchEvent(new Event('open'))
  assert.equal(showLoader(), false)
  t.mock.timers.tick(60_000)
  page.stayDisconnected(site)
  subscribe()
  assert.equal(sockets.length, 3)
  assert.equal(showLoader(), false)
  page.disconnect()
  page.prepare(site)
  page.connect(site, 'all', ['sg-01'], () => {})
  assert.equal(sockets.length, 3)
  assert.equal(page.states.get(site.index), 'stopped')
  subscribe(true)
  assert.equal(showLoader(), false)
  sockets[3].dispatchEvent(new Event('open'))
  assert.equal(showLoader(), false)
  page.disconnect()
})

test('a stalled handshake retries and a close at the connection deadline still prompts', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: instant })
  const connections = []
  const states = []
  let prompts = 0
  class Socket extends EventTarget {
    constructor() { super(); connections.push(this) }
    close() { this.closed = true; this.dispatchEvent(new Event('close')) }
  }
  const stop = openLive({
    base, pageOrigin: base, Socket, scope: 'sg-01', timeoutMinutes: 1, jwt: () => '',
    onBatch() {}, onStatus(state) { states.push(state) }, onTimeout() { prompts += 1 }
  })
  t.mock.timers.tick(15_000)
  assert.equal(connections[0].closed, true)
  assert.equal(states.at(-1), 'reconnecting')
  t.mock.timers.tick(1000)
  connections[1].dispatchEvent(new Event('open'))
  t.mock.timers.setTime(Date.now() + 60_000)
  connections[1].dispatchEvent(new Event('close'))
  assert.equal(prompts, 1)
  t.mock.timers.tick(60_000)
  assert.equal(connections.length, 2)
  stop()
})

test('WS backoff caps at 30 seconds and ten retries even after short-lived handshakes', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const connections = []
  const states = []
  class Socket extends EventTarget {
    constructor() { super(); connections.push(this) }
    close() { this.dispatchEvent(new Event('close')) }
  }
  const options = {
    base, pageOrigin: base, Socket, scope: 'sg-01', jwt: () => '', timeoutMinutes: 0,
    onBatch() {}, onStatus(state) { states.push(state) }, onTimeout() { assert.fail('Unexpected lifetime limit') }
  }
  const stop = openLive(options)
  const delays = [1000, 2000, 4000, 8000, 16000, 30_000, 30_000, 30_000, 30_000, 30_000]
  for (const [index, delay] of delays.entries()) {
    connections.at(-1).dispatchEvent(new Event('open'))
    connections.at(-1).dispatchEvent(new Event('error'))
    t.mock.timers.tick(delay - 1)
    assert.equal(connections.length, index + 1)
    t.mock.timers.tick(1)
    assert.equal(connections.length, index + 2)
  }
  connections.at(-1).dispatchEvent(new Event('close'))
  assert.equal(states.at(-1), 'disconnected')
  t.mock.timers.tick(60_000)
  assert.equal(connections.length, 11)
  stop()

  const cancelPending = openLive(options)
  connections.at(-1).dispatchEvent(new Event('close'))
  cancelPending()
  t.mock.timers.tick(30_000)
  assert.equal(connections.length, 12)
})

test('ServerCard transfer bar renders traffic before speed without dangling separators and uses centered fit-content CSS', async () => {
  const sfc = readFileSync(new URL('../src/components/ServerCard.vue', import.meta.url), 'utf8')
  const match = sfc.match(/<dl v-if="directions\.length" class="aqua-transfer">[\s\S]*?<\/dl>/)
  assert.ok(match, 'Expected dl.aqua-transfer markup in ServerCard.vue')
  const { code } = compileTemplate({
    source: match[0], filename: 'ServerCard.vue', id: 'transfer-bar',
    compilerOptions: { mode: 'function' }
  })
  const render = new Function('Vue', code)(vueRuntime)

  const renderTransfer = async directions => {
    const app = createSSRApp({
      components: {
        DirectionIcon: {
          props: ['direction', 'active'],
          template: '<i class="dir-icon" :data-dir="direction" :data-active="String(active)"></i>'
        }
      },
      data: () => ({ directions }),
      methods: { t: key => `t:${key}` },
      render
    })
    return renderToString(app)
  }

  const bothHtml = await renderTransfer([
    { key: 'up', active: true, total: '12.5 GiB', speed: '3.2 MiB/s' },
    { key: 'down', active: false, total: '0 B', speed: '0 B/s' }
  ])
  assert.match(bothHtml, /t:transfer[\s\S]*12\.5 GiB[\s\S]*aqua-transfer-separator[\s\S]*·[\s\S]*t:speed[\s\S]*3\.2 MiB\/s/)
  assert.match(bothHtml, /title="12\.5 GiB"/)
  assert.match(bothHtml, /title="3\.2 MiB\/s"/)
  assert.match(bothHtml, /data-dir="up" data-active="true"/)
  assert.match(bothHtml, /data-dir="down" data-active="false"/)
  assert.equal((bothHtml.match(/aqua-transfer-separator/g) ?? []).length, 2)

  const totalOnlyHtml = await renderTransfer([{ key: 'up', active: false, total: '12.5 GiB', speed: null }])
  assert.match(totalOnlyHtml, /12\.5 GiB/)
  assert.equal(totalOnlyHtml.includes('aqua-transfer-separator'), false)
  assert.equal(totalOnlyHtml.includes('·'), false)

  const speedOnlyHtml = await renderTransfer([{ key: 'down', active: true, total: null, speed: '512 KiB/s' }])
  assert.match(speedOnlyHtml, /512 KiB\/s/)
  assert.equal(speedOnlyHtml.includes('aqua-transfer-separator'), false)
  assert.equal(speedOnlyHtml.includes('·'), false)

  const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8')
  assert.match(css, /font-variant-numeric:\s*tabular-nums/)
  assert.match(css, /\.aqua-transfer\s*\{[^}]*container:\s*aqua-transfer\s*\/\s*inline-size/)
  assert.match(css, /\.aqua-transfer-direction\s*\{[^}]*justify-self:\s*center;[^}]*inline-size:\s*fit-content;[^}]*max-inline-size:\s*100%;/)
  assert.equal(css.includes('inline-size: min(100%, 29ch)'), false)
  assert.match(css, /@container\s*\(inline-size\s*<\s*30em\)\s*\{[\s\S]*?\.aqua-transfer\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  assert.match(css, /@container\s+aqua-transfer\s*\(inline-size\s*<\s*26em\)\s*\{[\s\S]*?\.aqua-transfer-direction\s*\{\s*grid-column:\s*1\s*\/\s*-1;/)

  const transferPos = sfc.indexOf('class="aqua-transfer"')
  const connectionsPos = sfc.indexOf('class="aqua-server-connections"')
  assert.ok(transferPos > -1 && connectionsPos > -1 && transferPos < connectionsPos)
  assert.match(css, /\.aqua-transfer\s*\{[^}]*grid-row:\s*1\b/)
  assert.match(css, /\.aqua-server-connections\s*\{[^}]*grid-row:\s*2\b/)
  assert.match(css, /\.aqua-transfer\s*\+\s*\.aqua-server-connections\s*\{\s*box-shadow:\s*var\(--aqua-rule\)/)
})

test('detailFields formats values, respects visibility switches, and keeps load out of other public fields', () => {
  const t = key => `t:${key}`
  assert.equal(fieldValue('cpu', null, { locale: 'en', t }), '—')
  assert.equal(fieldValue('ram_used', 1024, { locale: 'en', t }), '1,024 MB')
  assert.equal(fieldValue('net_rx', 2048, { locale: 'en', t }), '2 KiB')
  assert.equal(fieldValue('net_in_speed', 1024, { locale: 'en', t }), '1 KiB/s')
  assert.equal(fieldValue('read_iops', 50, { locale: 'en', t }), '50 ops/s')
  assert.equal(fieldValue('util', 33.5, { locale: 'en', t }), '33.5%')
  assert.equal(fieldValue('await_ms', 4.2, { locale: 'en', t }), '4.2 ms')
  assert.equal(fieldValue('traffic_limit', '1', { locale: 'en', t }), '1 GiB')
  assert.equal(fieldValue('price', -1, { locale: 'en', t }), 't:free')
  assert.equal(fieldValue('is_hidden', '1', { locale: 'en', t }), 't:hidden')
  assert.equal(fieldValue('ip_v4', '1', { locale: 'en', t }), 't:reachable')
  assert.equal(fieldValue('auto_renewal', '0', { locale: 'en', t }), 't:disabled')
  assert.equal(fieldValue('traffic_calc_type', 'total', { locale: 'en', t }), 't:combined')
  assert.equal(fieldValue('collect_interval', 5, { locale: 'en', t }), '5 s')
  assert.equal(fieldValue('custom_obj', { ok: true }, { locale: 'en', t }), '{"ok":true}')

  assert.deepEqual(buildFieldSets({ server: null, t }), [])
  assert.deepEqual(buildFieldSets({ server: [], t }), [])

  const sets = Object.fromEntries(buildFieldSets({
    server: {
      id: 'sg-01', arch: 'amd64', ip_v4: '1', ip_v6: '0',
      cpu: 12, load: '0.2 0.3 0.4', load_avg: '0.2 0.3 0.4',
      net_rx: 1024, price: '10', expire_date: '2027-01-01',
      custom_ct: '1.1.1.1', ping_ct: 10,
      disk: { read_bps: 512 },
      sysConfig: { long_history_points: 120 },
      extra_field: 'alpha'
    },
    switches: { show_tf: false, show_price: false, show_expire: false, custom_ct_name: 'CN2' },
    locale: 'en',
    t
  }))

  assert.deepEqual(sets.identity, [
    ['id', 't:id', 'sg-01'],
    ['arch', 't:architecture', 'amd64'],
    ['ip_v4', 't:ipv4Only', 't:reachable'],
    ['ip_v6', 't:ipv6Only', 't:unreachable']
  ])
  assert.deepEqual(sets.network, [])
  assert.deepEqual(sets.billing, [])
  assert.deepEqual(sets.probe, [['sysConfig.long_history_points', 't:long_history_points', '120']])
  assert.deepEqual(sets.target, [['custom_ct', 'CN2', '1.1.1.1']])
  assert.deepEqual(sets.io, [['disk.read_bps', 't:read_bps', '512 B/s']])
  assert.deepEqual(sets.fields, [['extra_field', 't:extra_field', 'alpha']])
})

test('buildDetailCharts constructs standard and optional charts with three-state probes', () => {
  const t = (key, values = {}) => values.minutes ? `${key}:${values.minutes}` : `t:${key}`
  const basic = buildDetailCharts({
    server: { cpu: 20, ping_ct: 0, ping_cu: false, loss_ct: null },
    points: [],
    switches: {},
    locale: 'en',
    t
  })
  assert.deepEqual(basic.map(chart => chart.key), ['cpu', 'memory', 'network', 'delay', 'loss', 'connection'])
  assert.deepEqual(basic.find(chart => chart.key === 'delay').series.map(item => [item.label, item.current]), [['Telecom', 0]])
  assert.deepEqual(basic.find(chart => chart.key === 'loss').series.map(item => [item.label, item.current]), [['Telecom', null]])

  const full = buildDetailCharts({
    server: {
      cpu: 50, processes: 120, ram_used: 512, ram_total: 1024,
      net_out_speed: 100, net_in_speed: 200,
      disk: { read_bps: 1024, await_ms: 2 },
      load: '0.5, 1.0, 1.5',
      gpu_info: JSON.stringify([{ id: 0, name: 'RTX', info: 45 }])
    },
    points: [{ timestamp: instant, load_avg: '0.1 0.2 0.3', gpu_info: [{ id: 0, name: 'RTX', info: 30 }] }],
    switches: {},
    locale: 'en',
    t
  })
  assert.deepEqual(full.map(chart => chart.key), ['cpu', 'memory', 'network', 'io', 'delay', 'loss', 'connection', 'load', 'gpu'])
  assert.deepEqual(full.find(chart => chart.key === 'load').series.map(item => item.current), [0.5, 1, 1.5])
  assert.deepEqual(full.find(chart => chart.key === 'gpu').series[0], {
    label: 'RTX', axis: undefined, unit: undefined, current: 45, points: [[instant, 30]]
  })
})

test('shared utility helpers check plain objects, load averages, JSON storage, and language clearing', () => {
  assert.equal(isPlainObject({}), true)
  assert.equal(isPlainObject(Object.create(null)), true)
  assert.equal(isPlainObject(null), false)
  assert.equal(isPlainObject([]), false)
  assert.equal(isPlainObject(new Date()), false)

  assert.equal(loadAverageText({ load_avg: ' 0.1 0.2 0.3 ' }), '0.1 0.2 0.3')
  assert.equal(loadAverageText({ load_avg: '  ', load: '1.1, 2.2, 3.3' }), '1.1, 2.2, 3.3')
  assert.equal(loadAverageText(null), '')

  const saved = new Map([['bad', '{broken']])
  const storage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key)
  }
  assert.equal(readJsonStorage('missing', storage), null)
  assert.equal(readJsonStorage('bad', storage), null)
  writeJsonStorage('ok', { a: 1 }, storage)
  assert.deepEqual(readJsonStorage('ok', storage), { a: 1 })
  writeJsonStorage('ok', null, storage)
  assert.equal(readJsonStorage('ok', storage), null)

  const previousWindow = globalThis.window
  const removed = []
  globalThis.window = {
    localStorage: {
      removeItem: key => removed.push(key),
      setItem: () => assert.fail('Should not fall back when removeItem succeeds')
    }
  }
  try {
    clearLanguagePreference()
    assert.deepEqual(removed, ['language_preference'])
    const written = []
    globalThis.window = {
      localStorage: {
        removeItem() { throw new Error('blocked') },
        setItem: (key, value) => written.push([key, value])
      }
    }
    clearLanguagePreference()
    assert.deepEqual(written, [['language_preference', '']])
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})

test('createBatchBuffer raw mode buffers until ready, respects limit, and throttles flushes to 1s', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const previousDocument = globalThis.document
  globalThis.document = { hidden: false }
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  })

  const flushed = []
  const batch = createBatchBuffer(items => flushed.push(items), { raw: true, limit: 2 })
  batch.add({ bad: true }, instant, true)
  batch.add({ samples: [{ ts: instant, data: { cpu: 1 } }] }, instant, false)
  batch.add({ samples: [{ ts: instant + 1000, data: { cpu: 2 } }] }, instant + 1000, false)
  batch.add({ samples: [{ ts: instant + 2000, data: { cpu: 3 } }] }, instant + 2000, false)
  t.mock.timers.tick(2000)
  assert.equal(flushed.length, 0)

  batch.flush()
  assert.equal(flushed.length, 1)
  assert.deepEqual(flushed[0].map(item => item.update.samples[0].data.cpu), [2, 3])

  batch.add({ samples: [{ ts: instant + 3000, data: { cpu: 4 } }] }, instant + 3000, true)
  t.mock.timers.tick(500)
  assert.equal(flushed.length, 1)
  t.mock.timers.tick(500)
  assert.equal(flushed.length, 2)
  assert.equal(flushed[1][0].update.samples[0].data.cpu, 4)

  batch.add({ samples: [{ ts: instant + 4000, data: { cpu: 5 } }] }, instant + 4000, true)
  batch.clear()
  t.mock.timers.tick(2000)
  assert.equal(flushed.length, 2)
})

test('OverviewSummary uses traffic-summary icon, leading fallback, and human-readable byte tooltips', async () => {
  const sfc = readFileSync(new URL('../src/components/OverviewSummary.vue', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8')
  assert.match(sfc, /import\s+trafficSummaryIcon\s+from\s+['"]\.\.\/assets\/traffic-summary\.png['"]/)
  assert.match(sfc, /function\s+trafficValues\s*\(traffic\)\s*\{[\s\S]*?title:\s*bytes\(raw,\s*'',\s*false,\s*locale\.value\)/)
  assert.equal(sfc.includes("title: format(raw, ' B'"), false)

  const templateMatch = sfc.match(/<template>([\s\S]*?)<\/template>/)
  assert.ok(templateMatch, 'Expected <template> in OverviewSummary.vue')
  const { code } = compileTemplate({
    source: templateMatch[1], filename: 'OverviewSummary.vue', id: 'overview-summary',
    compilerOptions: { mode: 'function' }
  })
  const render = new Function('Vue', code)(vueRuntime)

  const renderSummary = async pairPanels => {
    const app = createSSRApp({
      components: {
        DirectionIcon: {
          props: ['direction', 'active'],
          template: '<i class="dir-icon" :data-dir="direction" :data-active="String(active)"></i>'
        },
        ReportAge: {
          props: ['timestamp'],
          template: '<time>{{ timestamp }}</time>'
        }
      },
      data: () => ({
        trafficSummaryIcon: '/assets/traffic-summary.png',
        onlineReadings: [['onlineOfTotal', '1 / 1']],
        onlineTitle: 'online 1 / 1',
        pairPanels,
        tooltip: null,
        lastReport: null,
        stats: { upload: 100, download: 0 },
        directions: ['upload', 'download'],
        directionLabels: { upload: 'up', download: 'down', total: 'summaryTotal' }
      }),
      methods: {
        t: key => `t:${key}`,
        showTooltip() {},
        hideTooltip() {}
      },
      render
    })
    return renderToString(app)
  }

  const withTotalHtml = await renderSummary([
    {
      heading: 'trafficSummary',
      labels: ['Boot', 'Cycle'],
      readings: [
        ['summaryTotal', { left: '2 GiB', right: '1 GiB', description: 'Total' }],
        ['up', { left: '1 GiB', right: '512 MiB', description: 'Up' }]
      ]
    }
  ])
  assert.match(withTotalHtml, /data-reading="summaryTotal"[\s\S]*?<dt><img src="\/assets\/traffic-summary\.png" class="aqua-direction-icon aqua-summary-icon is-active"[^>]*><span class="aqua-sr-only">t:summaryTotal<\/span><\/dt>/)
  assert.equal(withTotalHtml.includes('aqua-summary-leading'), false)

  const withoutTotalHtml = await renderSummary([
    {
      heading: 'trafficSummary',
      labels: ['Boot', 'Cycle'],
      readings: [['up', { left: '1 GiB', right: '512 MiB', description: 'Up' }]]
    }
  ])
  assert.match(withoutTotalHtml, /<div class="aqua-summary-leading"><img src="\/assets\/traffic-summary\.png" class="aqua-direction-icon aqua-summary-icon is-active"[^>]*><\/div>/)

  assert.match(css, /#cfs-aqua\s+\.aqua-summary-icon\s*\{[^}]*inline-size:\s*1\.2em;[^}]*block-size:\s*1\.2em;/)
  assert.match(css, /#cfs-aqua\s+\[data-summary="trafficSummary"\]\s+\.aqua-summary-fields:has\(>\s*\.aqua-summary-leading\)\s*\{[^}]*grid-template-columns:\s*auto;/)
  assert.match(css, /html\[data-theme="dark"\]\s+#cfs-aqua\s+\.aqua-direction-icon\s*\{[^}]*filter:\s*invert\(1\);/)
})

test('ServerCard transfer bar uses monthly reset-cycle traffic fields', () => {
  const sfc = readFileSync(new URL('../src/components/ServerCard.vue', import.meta.url), 'utf8')
  assert.match(sfc, /key:\s*'up'[\s\S]*?total:\s*total\(data\.net_tx_monthly\)/)
  assert.match(sfc, /key:\s*'down'[\s\S]*?total:\s*total\(data\.net_rx_monthly\)/)
  assert.equal(/total\(data\.net_[rt]x\)/.test(sfc), false)
  assert.match(sfc, /<span class="aqua-sr-only">\{\{\s*t\('transfer'\)\s*\}\}\s*<\/span>/)
})

test('i18n and locales use reset-cycle wording and define loadingServer across all 7 locales', () => {
  const i18nSource = readFileSync(new URL('../src/utils/i18n.js', import.meta.url), 'utf8')
  const localesSource = readFileSync(new URL('../src/utils/locales.js', import.meta.url), 'utf8')
  assert.equal(i18nSource.includes('本期'), false)
  assert.equal(localesSource.includes('本期'), false)

  const monitor = createMonitor({ bases: [base] })
  const { t } = createApp({}).provide(MonitorKey, monitor).runWithContext(useLabels)

  monitor.setLanguage('zh')
  assert.equal(t('sortTrafficUsed'), '本次重置周期用量最高')
  assert.equal(t('periodTraffic'), '本次重置周期')
  assert.equal(t('billingPeriod'), '本次重置周期')
  assert.equal(t('net_rx_monthly'), '本次重置周期接收')
  assert.equal(t('net_tx_monthly'), '本次重置周期发送')

  for (const { code } of LANGUAGES) {
    monitor.setLanguage(code)
    const loadingText = t('loadingServer', { name: 'Tokyo-01' })
    assert.ok(loadingText.includes('Tokyo-01') && loadingText !== 'loadingServer', `Expected loadingServer translation for ${code}`)
    assert.notEqual(t('periodTraffic'), 'periodTraffic')
    assert.notEqual(t('billingPeriod'), 'billingPeriod')
  }

  const twKeys = Object.keys(additionalLabels['zh-TW']).sort()
  for (const code of ['ja', 'id', 'fr', 'es']) {
    assert.deepEqual(Object.keys(additionalLabels[code]).sort(), twKeys)
  }
})

test('SiteMenu converges settings with admin link and ThemeSettings renders as a floating Aqua dialog', async () => {
  const appSfc = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  const siteMenuSfc = readFileSync(new URL('../src/components/SiteMenu.vue', import.meta.url), 'utf8')
  const settingsSfc = readFileSync(new URL('../src/components/ThemeSettings.vue', import.meta.url), 'utf8')
  const themeCss = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8')
  const detailCss = readFileSync(new URL('../src/detail.css', import.meta.url), 'utf8')

  assert.match(appSfc, /<SiteMenu[\s\S]*?:can-settings="authorized"[\s\S]*?@open-settings="settingsOpen = true"/)
  assert.match(appSfc, /<ThemeSettings\s+v-if="authorized"\s+:open="settingsOpen"\s+:settings="settings"\s+@close="settingsOpen = false"\s*\/>/)
  const toolbarSection = appSfc.match(/<header class="aqua-toolbar">[\s\S]*?<\/header>/)
  assert.ok(toolbarSection)
  assert.equal(toolbarSection[0].includes("t('settings')"), false)

  assert.match(siteMenuSfc, /defineProps\(\{\s*adminHref:\s*String,\s*canSettings:\s*Boolean\s*\}\)/)
  assert.match(siteMenuSfc, /defineEmits\(\['open-settings'\]\)/)
  const menuTemplate = siteMenuSfc.match(/<template>([\s\S]*?)<\/template>/)
  const { code: menuCode } = compileTemplate({
    source: menuTemplate[1], filename: 'SiteMenu.vue', id: 'site-menu',
    compilerOptions: { mode: 'function' }
  })
  const renderMenu = state => renderToString(createSSRApp({
    data: () => ({ open: true, ...state }),
    computed: { hasMenu() { return Boolean(this.adminHref || this.canSettings) } },
    methods: {
      t: key => `t:${key}`,
      openSettings() {},
      closeWithKeyboard() {},
      focusFirstItem() {},
      moveFocus() {}
    },
    render: new Function('Vue', menuCode)(vueRuntime)
  }))

  const bothMenu = await renderMenu({ canSettings: true, adminHref: '/admin#/admin' })
  assert.match(bothMenu, /<button[^>]*class="aqua-menu-item"[^>]*>t:settings<\/button>/)
  assert.match(bothMenu, /<a[^>]*class="aqua-menu-item"[^>]*href="\/admin#\/admin"[^>]*>t:admin<\/a>/)
  const settingsOnlyMenu = await renderMenu({ canSettings: true, adminHref: undefined })
  assert.match(settingsOnlyMenu, /class="aqua-menu-item"[^>]*>t:settings<\/button>/)
  assert.equal(settingsOnlyMenu.includes('t:admin'), false)
  const emptyMenu = await renderMenu({ canSettings: false, adminHref: undefined })
  assert.equal(emptyMenu.includes('aqua-site-links'), false)

  assert.match(settingsSfc, /import\s+['"]\.\.\/detail\.css['"]/)
  const settingsTemplate = settingsSfc.match(/<template>([\s\S]*?)<\/template>/)
  const { code: settingsCode } = compileTemplate({
    source: settingsTemplate[1], filename: 'ThemeSettings.vue', id: 'theme-settings',
    compilerOptions: { mode: 'function' }
  })
  const renderSettingsDialog = (overrides = {}) => renderToString(createSSRApp({
    data: () => ({
      open: true,
      SORT_ORDERS,
      sortOrderLabels: {
        default: 'defaultOrder', trafficUsed: 'sortTrafficUsed', trafficPercent: 'sortTrafficPercent',
        upload: 'sortUpload', download: 'sortDownload', expiry: 'sortExpiry'
      },
      lineMode: 'custom',
      customLineCount: 3,
      themeOptions: { sort_order: 'upload', three_net_panel_count: 3, show_admin_link: true },
      settings: { status: { value: 'autoSave' }, update() {}, retry() {}, reset() {} },
      jsonText: '{}',
      jsonError: '',
      ...overrides
    }),
    methods: {
      t: key => `t:${key}`,
      emit() {},
      onLineModeChange() {},
      onCustomLineInput() {},
      onCustomLineChange() {},
      onInput() {},
      formatEditor() {},
      resetEditor() {},
      applyEditor() {}
    },
    render: new Function('Vue', settingsCode)(vueRuntime)
  }))
  const settingsHtml = await renderSettingsDialog()
  assert.match(settingsHtml, /^<dialog[^>]*id="aqua-settings"[^>]*class="aqua-detail-window aqua-settings-window"[^>]*aria-labelledby="aqua-settings-title"/)
  assert.match(settingsHtml, /<header class="aqua-detail-header">[\s\S]*?class="aqua-detail-close"[\s\S]*?<h1 id="aqua-settings-title"[^>]*>t:settings<\/h1>/)
  assert.match(settingsHtml, /<div class="aqua-detail-scroll">[\s\S]*?class="aqua-setting-fields"[\s\S]*?class="aqua-setting-json"/)
  assert.match(settingsHtml, /t:sortBy[\s\S]*?<option[^>]*value="upload"[^>]*>t:sortUpload<\/option>/)
  assert.match(settingsHtml, /class="aqua-setting-line-control"[\s\S]*?<option value="default">t:defaultLines<\/option>[\s\S]*?<option value="0">t:hideLines<\/option>[\s\S]*?<option value="custom">t:customLineCount<\/option>/)
  assert.match(settingsHtml, /<input[^>]*type="number"[^>]*min="1"[^>]*max="8"[^>]*class="aqua-button aqua-setting-number"/)

  const defaultModeHtml = await renderSettingsDialog({ lineMode: 'default', themeOptions: { sort_order: 'default', three_net_panel_count: 'default', show_admin_link: true } })
  assert.equal(defaultModeHtml.includes('aqua-setting-number'), false)

  assert.match(themeCss, /#cfs-aqua\s+\.aqua-menu-links\s+\.aqua-menu-item\s*\{[^}]*display:\s*block;[^}]*inline-size:\s*100%;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-menu-links\s+\.aqua-menu-item:is\(:hover,\s*:focus-visible\)\s*\{\s*color:\s*white;\s*background:\s*var\(--aqua-selected\);/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-settings-window\s+\.aqua-setting-panel\s*\{[^}]*margin:\s*0;[^}]*box-shadow:\s*none;/)
  assert.match(detailCss, /#cfs-aqua\s+\.aqua-detail-window\.aqua-settings-window\s*\{[^}]*inline-size:\s*min\(44rem,\s*calc\(100% - 2 \* var\(--aqua-window-inset\)\)\);[^}]*block-size:\s*auto;[^}]*max-block-size:\s*min\(88dvb,\s*46rem\);/)
})

test('ServerDetail shows compact is-loading popup carrying serverTitle before data arrives', async () => {
  const sfc = readFileSync(new URL('../src/views/ServerDetail.vue', import.meta.url), 'utf8')
  const detailCss = readFileSync(new URL('../src/detail.css', import.meta.url), 'utf8')
  assert.match(sfc, /const\s+loadingDialog\s*=\s*computed\(\(\)\s*=>\s*!server\.value\s*&&\s*!currentError\.value\)/)

  const dialogMatch = sfc.match(/<dialog[\s\S]*?<\/dialog>/)
  assert.ok(dialogMatch, 'Expected <dialog> in ServerDetail.vue')
  const { code } = compileTemplate({
    source: dialogMatch[0], filename: 'ServerDetail.vue', id: 'server-detail',
    compilerOptions: { mode: 'function' }
  })
  const render = new Function('Vue', code)(vueRuntime)

  const renderDetail = state => renderToString(createSSRApp({
    components: {
      DetailFieldPanels: { template: '<div />' },
      DetailSnapshot: { template: '<div />' },
      LiveStatus: { template: '<div />' },
      MetricsChart: { template: '<div />' },
      SiteLoginNotice: { template: '<div />' }
    },
    data: () => ({
      shared: false,
      visible: true,
      sites: [{ base }],
      site: { base },
      server: null,
      serverTitle: 'Tokyo-01',
      points: [],
      range: 0.167,
      realtime: false,
      canUseRange: [0.167],
      gap: 0,
      currentError: '',
      historyError: '',
      fetchingHistory: false,
      socketState: 'connecting',
      now: instant,
      online: true,
      live: true,
      switches: {},
      charts: [],
      ...state
    }),
    computed: {
      loadingDialog() { return !this.server && !this.currentError }
    },
    methods: {
      t: (key, values = {}) => values.name ? `t:${key}:${values.name}` : `t:${key}`,
      emit() {},
      subscribe() {},
      loadHistory() {},
      clockLabel: hours => String(hours)
    },
    render
  }))

  const loadingHtml = await renderDetail({ server: null, currentError: '' })
  assert.match(loadingHtml, /^<dialog[^>]*class="aqua-detail-window is-loading"/)
  assert.match(loadingHtml, /<h1 id="aqua-detail-title"[^>]*>Tokyo-01<\/h1>/)
  assert.match(loadingHtml, /<div class="aqua-detail-loading" role="status"><p class="aqua-detail-loading-text">t:loadingServer:Tokyo-01<\/p><div class="aqua-detail-loading-track" aria-hidden="true"><\/div><\/div>/)

  const loadedHtml = await renderDetail({ server: { id: 'jp-01', name: 'Tokyo-01' } })
  assert.match(loadedHtml, /^<dialog[^>]*class="aqua-detail-window"/)
  assert.equal(loadedHtml.includes('is-loading'), false)
  assert.equal(loadedHtml.includes('aqua-detail-loading'), false)

  assert.match(detailCss, /#cfs-aqua\s+\.aqua-detail-window\.is-loading\s*\{[^}]*inline-size:\s*min\(26rem,\s*calc\(100% - 2 \* var\(--aqua-window-inset\)\)\);[^}]*block-size:\s*auto;/)
  assert.match(detailCss, /#cfs-aqua\s+\.aqua-detail-loading\b/)
  assert.match(detailCss, /#cfs-aqua\s+\.aqua-detail-loading-text\b/)
  assert.match(detailCss, /#cfs-aqua\s+\.aqua-detail-loading-track\b/)
})

test('formatDuration formats seconds, minutes, hours, days, and invalid inputs across all 7 locales', () => {
  const monitor = createMonitor({ bases: [base] })
  const { t } = createApp({}).provide(MonitorKey, monitor).runWithContext(useLabels)

  monitor.setLanguage('en')
  assert.equal(formatDuration(Number.NaN, t), 'No data')
  assert.equal(formatDuration(Number.POSITIVE_INFINITY, t), 'No data')
  assert.equal(formatDuration(-1, t), 'No data')
  assert.equal(formatDuration(null, t), 'No data')
  assert.equal(formatDuration(0, t), '0s')
  assert.equal(formatDuration(45_900, t), '45s')
  assert.equal(formatDuration(60_000, t), '1 min')
  assert.equal(formatDuration(59 * 60_000 + 59_000, t), '59 min')
  assert.equal(formatDuration(3_600_000, t), '1 h')
  assert.equal(formatDuration(2 * 3_600_000 + 15 * 60_000, t), '2 h 15 min')
  assert.equal(formatDuration(86_400_000, t), '1 d')
  assert.equal(formatDuration(3 * 86_400_000 + 5 * 3_600_000, t), '3 d 5 h')

  monitor.setLanguage('zh')
  assert.equal(formatDuration(12_000, t), '12 秒')
  assert.equal(formatDuration(2 * 3_600_000 + 15 * 60_000, t), '2 小时 15 分钟')
  assert.equal(formatDuration(3 * 86_400_000 + 5 * 3_600_000, t), '3 天 5 小时')

  const twKeys = Object.keys(additionalLabels['zh-TW']).sort()
  for (const { code } of LANGUAGES) {
    monitor.setLanguage(code)
    assert.notEqual(t('offlineDuration'), 'offlineDuration', `Expected offlineDuration for ${code}`)
    const sec = t('secondsCount', { count: 12 })
    assert.ok(sec.includes('12') && sec !== 'secondsCount', `Expected secondsCount for ${code}`)
    assert.notEqual(formatDuration(5 * 3_600_000 + 20 * 60_000, t), '')
    if (code !== 'zh' && code !== 'en') {
      assert.deepEqual(Object.keys(additionalLabels[code]).sort(), twKeys)
    }
  }
})

test('offline ServerCard uses red Aqua well + OfflineSummary without duplicate last-seen footer', async () => {
  const serverCardSfc = readFileSync(new URL('../src/components/ServerCard.vue', import.meta.url), 'utf8')
  const offlineSfc = readFileSync(new URL('../src/components/OfflineSummary.vue', import.meta.url), 'utf8')
  const themeCss = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8')

  assert.equal(serverCardSfc.includes('aqua-server-last-seen'), false)
  assert.match(serverCardSfc, /<article\s+class="aqua-panel aqua-server"\s+:class="\{\s*'is-offline':\s*!online\s*\}"/)
  assert.match(serverCardSfc, /<OfflineSummary\s+v-if="!online"\s+:last-seen="lastReport"\s+:fallback-now="now"\s*\/>/)
  assert.match(serverCardSfc, /<ProbeMatrix\s+v-else\s+:rows="paths"\s*\/>/)

  const offlineTemplate = parse(offlineSfc).descriptor.template
  assert.ok(offlineTemplate, 'Expected <template> in OfflineSummary.vue')
  const { code: offlineCode } = compileTemplate({
    source: offlineTemplate.content, filename: 'OfflineSummary.vue', id: 'offline-summary',
    compilerOptions: { mode: 'function' }
  })
  const renderOffline = new Function('Vue', offlineCode)(vueRuntime)

  const renderOfflineSummary = (lastSeen, fallbackNow, injectedClock) => {
    const app = createSSRApp({
      props: {
        lastSeen: { type: Number, default: null },
        fallbackNow: { type: Number, required: true }
      },
      data: () => ({}),
      computed: {
        lastSeenLabel() { return this.lastSeen !== null ? timeLabel(this.lastSeen) : 'No data' },
        lastSeenIso() { return this.lastSeen !== null ? new Date(this.lastSeen).toISOString() : undefined },
        durationLabel() {
          const clock = injectedClock ? injectedClock.value : this.fallbackNow
          return this.lastSeen !== null ? formatDuration(Math.max(0, clock - this.lastSeen), this.t) : 'No data'
        }
      },
      methods: {
        t: (key, values = {}) => {
          if (key === 'lastSeen') return 'Last seen'
          if (key === 'offlineDuration') return 'Offline for'
          if (key === 'notReported') return 'No data'
          if (key === 'secondsCount') return `${values.count}s`
          if (key === 'minutes') return `${values.minutes} min`
          if (key === 'hours') return `${values.hours} h`
          if (key === 'days') return `${values.days} d`
          return key
        }
      },
      render: renderOffline
    }, { lastSeen, fallbackNow })
    if (injectedClock) app.provide(ReportClockKey, injectedClock)
    return renderToString(app)
  }

  const lastReport = instant - 305_000
  const offlineHtml = await renderOfflineSummary(lastReport, instant)
  assert.match(offlineHtml, /^<div class="aqua-card-probes aqua-card-offline"><dl class="aqua-offline-list">/)
  assert.match(offlineHtml, /<dt class="aqua-truncate">Last seen<\/dt>/)
  assert.match(offlineHtml, new RegExp(`<time datetime="${new Date(lastReport).toISOString()}">${timeLabel(lastReport)}</time>`))
  assert.match(offlineHtml, /<dt class="aqua-truncate">Offline for<\/dt><dd class="aqua-truncate" title="5 min">5 min<\/dd>/)

  const clockOverrideHtml = await renderOfflineSummary(lastReport, instant, vueRuntime.ref(instant + 3_600_000))
  assert.match(clockOverrideHtml, /title="1 h 5 min">1 h 5 min<\/dd>/)

  const missingReportHtml = await renderOfflineSummary(null, instant)
  assert.equal(missingReportHtml.includes('<time'), false)
  assert.match(missingReportHtml, /<dt class="aqua-truncate">Last seen<\/dt><dd class="aqua-truncate" title="No data">(?:<!--\[-->)?No data(?:<!--\]-->)?<\/dd>/)
  assert.match(missingReportHtml, /<dt class="aqua-truncate">Offline for<\/dt><dd class="aqua-truncate" title="No data">No data<\/dd>/)

  const cardTemplate = parse(serverCardSfc).descriptor.template
  assert.ok(cardTemplate, 'Expected <template> in ServerCard.vue')
  const { code: cardCode } = compileTemplate({
    source: cardTemplate.content, filename: 'ServerCard.vue', id: 'server-card',
    compilerOptions: { mode: 'function' }
  })
  const renderCard = new Function('Vue', cardCode)(vueRuntime)

  const renderServerCard = ({ online }) => renderToString(createSSRApp({
    components: {
      RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' },
      DirectionIcon: { props: ['direction', 'active'], template: '<i />' },
      ProbeMatrix: { props: ['rows'], template: '<div class="aqua-card-probes" data-stub="probes" />' },
      OfflineSummary: {
        props: ['lastSeen', 'fallbackNow'],
        template: `<div class="aqua-card-probes aqua-card-offline" data-stub="offline" :data-last-seen="String(lastSeen)" :data-now="String(fallbackNow)" />`
      }
    },
    data: () => ({
      online,
      lastReport: online ? instant : lastReport,
      now: instant,
      server: { id: 'jp-01', name: 'Tokyo-01', os: 'Linux' },
      route: '/server/jp-01',
      flagUrl: '',
      failedFlag: '',
      ipVersions: [],
      loadAverage: '',
      kernelVersion: '',
      agent: '',
      architecture: '',
      systemLocation: '',
      tags: [],
      group: '',
      hasNetwork: false,
      directions: [],
      connections: [],
      boot: null,
      uptime: '',
      uptimeTitle: '',
      metrics: [],
      paths: [{ id: 'ct', name: 'Telecom' }],
      expiry: null,
      expiryText: '',
      fee: '',
      renewal: '',
      osIcon: '',
      failedOSIcon: '',
      locale: 'en'
    }),
    methods: {
      t: key => key,
      percentLabel: value => `${value}%`,
      progress: value => `${value}%`,
      timeLabel
    },
    render: renderCard
  }))

  const offlineCardHtml = await renderServerCard({ online: false })
  assert.match(offlineCardHtml, /^<article class="aqua-panel aqua-server is-offline">/)
  assert.match(offlineCardHtml, /class="aqua-card-probes aqua-card-offline" data-stub="offline"/)
  assert.equal(offlineCardHtml.includes('data-stub="probes"'), false)
  assert.equal(offlineCardHtml.includes('aqua-server-last-seen'), false)

  const onlineCardHtml = await renderServerCard({ online: true })
  assert.match(onlineCardHtml, /^<article class="aqua-panel aqua-server">/)
  assert.equal(onlineCardHtml.includes('is-offline'), false)
  assert.match(onlineCardHtml, /class="aqua-card-probes" data-stub="probes"/)
  assert.equal(onlineCardHtml.includes('aqua-card-offline'), false)
  assert.equal(onlineCardHtml.includes('aqua-server-last-seen'), false)

  for (const token of ['--aqua-danger-rim', '--aqua-danger-ring', '--aqua-danger-shadow', '--aqua-danger-well-rim']) {
    assert.match(themeCss, new RegExp(`#cfs-aqua\\s*\\{[\\s\\S]*?${token}:`))
    assert.match(themeCss, new RegExp(`html\\[data-theme="dark"\\]\\s*#cfs-aqua\\s*\\{[\\s\\S]*?${token}:`))
  }
  assert.equal(themeCss.includes('aqua-server-last-seen'), false)
  assert.equal(themeCss.includes('[last-seen]'), false)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-server\s*\{[^}]*grid-row:\s*span 11;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-server-body\s*\{[^}]*grid-row:\s*network \/ end;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-card-billing\s*\{[^}]*grid-row:\s*billing \/ end;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-server\.is-offline\s*\{[^}]*--aqua-surface-rim:\s*var\(--aqua-danger-rim\);[^}]*box-shadow:[^}]*var\(--aqua-danger-ring\)[^}]*var\(--aqua-danger-shadow\)/)
  assert.doesNotMatch(themeCss, /#cfs-aqua\s+\.aqua-server\.is-offline\s*\{[^}]*border-width:/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-card-offline\s*\{[^}]*--aqua-well-rim:\s*var\(--aqua-danger-well-rim\);/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-offline-list\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-offline-list\s+dt\s*\{[^}]*text-overflow:\s*ellipsis;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-offline-list\s+dd\s*\{[^}]*text-overflow:\s*ellipsis;/)
})

test('createBatchBuffer accumulates consecutive probe samples within 1s into a single patch', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const previousDocument = globalThis.document
  globalThis.document = { hidden: false }
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  })

  const flushed = []
  const batch = createBatchBuffer(items => flushed.push(items))
  const site = { index: 0 }
  const row = { id: 'jp-01', last_updated: instant, ping: [{ ts: instant, ct: 10 }], loss: [{ ts: instant, ct: 0 }] }

  batch.add(site, row, { samples: [{ ts: instant + 100, data: { ping_ct: 11, loss_ct: 0 } }] }, instant + 100, { windowPoints: 3 })
  t.mock.timers.tick(0)
  assert.equal(flushed.length, 1)

  const afterFirst = { ...row, ...flushed[0][0].patch }
  batch.add(site, afterFirst, { samples: [{ ts: instant + 200, data: { ping_ct: 12, loss_ct: 0 } }] }, instant + 200, { windowPoints: 3 })
  batch.add(site, afterFirst, { samples: [{ ts: instant + 600, data: { ping_ct: 15, loss_ct: 5 } }] }, instant + 600, { windowPoints: 3 })
  t.mock.timers.tick(999)
  assert.equal(flushed.length, 1)
  t.mock.timers.tick(1)
  assert.equal(flushed.length, 2)
  assert.equal(flushed[1].length, 1)
  assert.deepEqual(flushed[1][0].patch.ping, [
    { ts: instant + 100, ct: 11 },
    { ts: instant + 200, ct: 12 },
    { ts: instant + 600, ct: 15 }
  ])
  assert.deepEqual(flushed[1][0].patch.loss, [
    { ts: instant + 100, ct: 0 },
    { ts: instant + 200, ct: 0 },
    { ts: instant + 600, ct: 5 }
  ])
})

test('ProbeMatrix toggles sparklines at <=3 vs >3 rows and ServerCard honors panel count and live fallback', async () => {
  const matrixSfc = readFileSync(new URL('../src/components/ProbeMatrix.vue', import.meta.url), 'utf8')
  const cardSfc = readFileSync(new URL('../src/components/ServerCard.vue', import.meta.url), 'utf8')
  const themeCss = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8')

  assert.match(matrixSfc, /const\s+showSparklines\s*=\s*computed\(\(\)\s*=>\s*props\.rows\.length\s*>\s*0\s*&&\s*props\.rows\.length\s*<=\s*3\)/)
  assert.match(matrixSfc, /<ProbeSparkline\s+v-if="showSparklines\s*&&\s*row\.trend\?\.delay\?\.points\?\.length"/)
  assert.match(matrixSfc, /<ProbeSparkline\s+v-if="showSparklines\s*&&\s*row\.trend\?\.loss\?\.points\?\.length"/)
  assert.match(cardSfc, /import\s*\{\s*resolveProbeLimit\s*\}\s*from\s*'\.\.\/utils\/config\.js'/)
  assert.match(cardSfc, /const\s+probeLimit\s*=\s*computed\(\(\)\s*=>\s*resolveProbeLimit\(switches\.value,\s*themeOptions\.value\)\)/)
  assert.match(cardSfc, /mergeLiveProbeWindow\(server\.value\.ping,\s*server\.value,\s*'ping_',\s*ts\)/)
  assert.match(cardSfc, /mergeLiveProbeWindow\(server\.value\.loss,\s*server\.value,\s*'loss_',\s*ts\)/)

  const matrixTemplate = parse(matrixSfc).descriptor.template
  assert.ok(matrixTemplate, 'Expected <template> in ProbeMatrix.vue')
  const { code: matrixCode } = compileTemplate({
    source: matrixTemplate.content, filename: 'ProbeMatrix.vue', id: 'probe-matrix',
    compilerOptions: { mode: 'function' }
  })
  const renderMatrix = new Function('Vue', matrixCode)(vueRuntime)

  const columnReadings = (rows, value, timeout) =>
    rows.filter(row => row?.[value] && !row[timeout]).map(row => row[value]).join('\n')

  const renderProbeRows = rows => renderToString(createSSRApp({
    components: {
      ProbeSparkline: {
        props: ['kind', 'name', 'trend'],
        template: '<canvas class="aqua-probe-sparkline" :data-kind="kind" :data-name="name"></canvas>'
      }
    },
    props: { rows: { type: Array, required: true } },
    computed: {
      showSparklines() { return this.rows.length > 0 && this.rows.length <= 3 },
      columns() {
        const sparklines = this.showSparklines
        let lanes = [this.rows]
        if (this.rows.length > 3) {
          const middle = Math.ceil(this.rows.length / 2)
          const right = this.rows.slice(middle)
          if (right.length < middle) right.push(null)
          lanes = [this.rows.slice(0, middle), right]
        }
        return lanes.map(lane => {
          const delayTrend = sparklines && lane.some(row => row?.trend?.delay?.points?.length)
          const lossTrend = sparklines && lane.some(row => row?.trend?.loss?.points?.length)
          const lossAveraged = lane.some(row => row?.lossAveraged)
          return {
            rows: lane,
            delayTrend,
            lossTrend,
            trend: delayTrend || lossTrend,
            lossAverages: lossAveraged && lane.every(row => !row?.lossRate || row.lossAveraged || row.lossTimeout),
            delayReadings: delayTrend ? columnReadings(lane, 'delay', 'delayTimeout') : undefined,
            lossReadings: lossTrend ? columnReadings(lane, 'lossRate', 'lossTimeout') : undefined
          }
        })
      }
    },
    methods: { t: key => `t:${key}` },
    render: renderMatrix
  }, { rows }))

  const makeRow = (id, name, withLossTrend = true) => ({
    id, name, delay: '12 ms', lossRate: '0%', delayTimeout: false, lossTimeout: false,
    delayFromWindow: false, lossAveraged: false,
    trend: {
      delay: { points: [{ time: instant, value: 12 }], latest: 12 },
      loss: { points: withLossTrend ? [{ time: instant, value: 0 }] : [], average: withLossTrend ? 0 : null },
      bucketCount: 20
    }
  })

  const threeHtml = await renderProbeRows([
    makeRow('ct', 'Telecom', true),
    makeRow('cu', 'Unicom', false),
    makeRow('cm', 'Mobile', true)
  ])
  assert.equal(threeHtml.includes('aqua-path-paired'), false)
  assert.match(threeHtml, /<table class="aqua-path-table aqua-path-trends">/)
  assert.equal((threeHtml.match(/class="aqua-probe-sparkline" data-kind="delay"/g) ?? []).length, 3)
  assert.equal((threeHtml.match(/class="aqua-probe-sparkline" data-kind="loss"/g) ?? []).length, 2)
  assert.equal(threeHtml.includes('data-column-readings='), true)

  const fourHtml = await renderProbeRows([
    makeRow('ct', 'Telecom'),
    makeRow('cu', 'Unicom'),
    makeRow('cm', 'Mobile'),
    makeRow('bd', 'BGP')
  ])
  assert.match(fourHtml, /<div class="aqua-card-probes aqua-path-paired">/)
  assert.equal((fourHtml.match(/<table class="aqua-path-table">/g) ?? []).length, 2)
  assert.equal(fourHtml.includes('aqua-path-trends'), false)
  assert.equal(fourHtml.includes('aqua-probe-sparkline'), false)
  assert.equal(fourHtml.includes('data-column-readings'), false)

  assert.match(themeCss, /#cfs-aqua\s+\.aqua-card-probes\.aqua-path-paired\s*\{[^}]*display:\s*flex;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-path-trends\s+thead\s+th:first-child\s*\{\s*width:\s*26%;\s*\}/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-path-value\[data-column-readings\]\s+\.aqua-path-reading\s*\{[^}]*contain:\s*initial;/)
  assert.match(themeCss, /#cfs-aqua\s+\.aqua-probe-sparkline\s*\{[^}]*inline-size:\s*100%;/)
})

test('ProbeSparkline maps live points across the full canvas width and aligns hoverBucket', () => {
  const sparklineSfc = readFileSync(new URL('../src/components/ProbeSparkline.vue', import.meta.url), 'utf8')
  const scriptContent = parse(sparklineSfc).descriptor.scriptSetup?.content || ''
  assert.equal(scriptContent.includes('bucketCount'), false)

  const lineWidthMatch = scriptContent.match(/const\s+lineWidth\s*=\s*([\d.]+)/)
  const insetMatch = scriptContent.match(/const\s+inset\s*=\s*([^\n]+)/)
  const pointXMatch = scriptContent.match(/function\s+pointX\([^)]*\)\s*\{[\s\S]*?\n\}/)
  const hoverIndexMatch = scriptContent.match(/function\s+hoverIndex\([^)]*\)\s*\{[\s\S]*?\n\}/)
  assert.ok(lineWidthMatch && insetMatch && pointXMatch && hoverIndexMatch)

  const { inset, pointX, hoverIndex } = new Function(`
    const lineWidth = ${lineWidthMatch[1]};
    const inset = ${insetMatch[1]};
    ${pointXMatch[0]}
    ${hoverIndexMatch[0]}
    return { inset, pointX, hoverIndex };
  `)()

  const width = 132
  assert.equal(pointX(0, 1, width), width / 2)
  assert.equal(pointX(0, 2, width), inset)
  assert.equal(pointX(1, 2, width), width - inset)
  assert.equal(pointX(1, 3, width), width / 2)

  assert.equal(hoverIndex(0, 0, width), -1)
  assert.equal(hoverIndex(10, 1, width), 0)
  assert.equal(hoverIndex(width - 10, 1, width), 0)
  for (const count of [2, 3, 5]) {
    for (let index = 0; index < count; index += 1) {
      assert.equal(hoverIndex(pointX(index, count, width), count, width), index)
    }
  }
})

test('openLive falls back to Date.now when message.ts is omitted and latestReportPatch retains probe updates past newer CPU timestamps', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: instant })
  const connections = []
  const batches = []
  class Socket extends EventTarget {
    constructor() { super(); connections.push(this) }
    close() {}
  }
  const stop = openLive({
    base, pageOrigin: base, Socket, scope: 'sg-01', jwt: () => '', timeoutMinutes: 0,
    onBatch: (updates, ts) => batches.push({ updates, ts }), onStatus() {}, onTimeout() {}
  })
  connections[0].dispatchEvent(new Event('open'))
  t.mock.timers.setTime(instant + 2500)
  connections[0].dispatchEvent(new MessageEvent('message', {
    data: JSON.stringify({ type: 'batchUpdate', updates: [{ serverId: 'sg-01', samples: [{ data: { ping_ct: 14 } }] }] })
  }))
  assert.equal(batches.length, 1)
  assert.equal(batches[0].ts, instant + 2500)
  stop()

  const baseRow = {
    id: 'sg-01',
    cpu: 40,
    sample_timestamp: instant + 5000,
    timestamp: instant + 6000,
    last_updated: instant + 5000,
    probe_timestamp: instant + 1000,
    ping: [{ ts: instant + 1000, ct: 10 }],
    loss: [{ ts: instant + 1000, ct: 0 }]
  }
  const probeBehindCpu = latestReportPatch(baseRow, {
    samples: [{ ts: instant + 4000, data: { cpu: 99, ping_ct: 18, loss_ct: 2 } }]
  }, instant + 5500, { windowPoints: 3 })
  assert.equal(probeBehindCpu.cpu, undefined)
  assert.equal(probeBehindCpu.sample_timestamp, undefined)
  assert.equal(probeBehindCpu.ping_ct, 18)
  assert.equal(probeBehindCpu.loss_ct, 2)
  assert.equal(probeBehindCpu.probe_timestamp, instant + 4000)
  assert.deepEqual(probeBehindCpu.ping, [{ ts: instant + 1000, ct: 10 }, { ts: instant + 4000, ct: 18 }])
  assert.deepEqual(probeBehindCpu.loss, [{ ts: instant + 1000, ct: 0 }, { ts: instant + 4000, ct: 2 }])
  assert.equal(probeBehindCpu.last_updated, instant + 5500)

  const staleMerged = { ...baseRow, ...probeBehindCpu }
  assert.equal(latestReportPatch(staleMerged, { samples: [{ ts: instant + 3000, data: { ping_ct: 88, cpu: 12 } }] }), null)

  const fallbackMsgTs = latestReportPatch(
    { id: 'sg-01', sample_timestamp: instant + 5000, last_updated: instant + 1000 },
    { samples: [{ data: { ping_ct: 21, loss_ct: 0 } }] },
    instant + 4500,
    { windowPoints: 3 }
  )
  assert.equal(fallbackMsgTs.ping_ct, 21)
  assert.equal(fallbackMsgTs.loss_ct, 0)
  assert.equal(fallbackMsgTs.probe_timestamp, instant + 4500)
  assert.deepEqual(fallbackMsgTs.ping, [{ ts: instant + 4500, ct: 21 }])

  const nestedMaps = latestReportPatch(
    { id: 'sg-01', sample_timestamp: instant + 5000, last_updated: instant + 1000 },
    { samples: [{ ts: instant + 4600, data: { ping: { ct: 25, cu: 31 }, loss: { ct: 0, cu: 5 } } }] },
    instant + 4600,
    { windowPoints: 3 }
  )
  assert.equal(nestedMaps.ping_ct, 25)
  assert.equal(nestedMaps.ping_cu, 31)
  assert.equal(nestedMaps.loss_ct, 0)
  assert.equal(nestedMaps.loss_cu, 5)
  assert.equal(nestedMaps.probe_timestamp, instant + 4600)
  assert.deepEqual(nestedMaps.ping, [{ ts: instant + 4600, ct: 25, cu: 31 }])
  assert.deepEqual(nestedMaps.loss, [{ ts: instant + 4600, ct: 0, cu: 5 }])

  const nestedArrays = latestReportPatch(
    { id: 'sg-01', sample_timestamp: instant + 5000, last_updated: instant + 1000 },
    { samples: [{ ts: instant + 4700, data: { ping: [{ ts: instant + 4700, ct: 19 }], loss: [{ ts: instant + 4700, ct: 0 }] } }] },
    instant + 4700,
    { windowPoints: 3 }
  )
  assert.equal(nestedArrays.ping_ct, 19)
  assert.equal(nestedArrays.loss_ct, 0)
  assert.deepEqual(nestedArrays.ping, [{ ts: instant + 4700, ct: 19 }])
})

test('ServerCard mergeLiveProbeWindow appends newer scalars, merges same-ts entries, and falls back when window is empty', () => {
  const cardSfc = readFileSync(new URL('../src/components/ServerCard.vue', import.meta.url), 'utf8')
  const scriptContent = parse(cardSfc).descriptor.scriptSetup?.content || ''
  const snapshotMatch = scriptContent.match(/function\s+liveProbeSnapshot\([^)]*\)\s*\{[\s\S]*?\n\}/)
  const mergeMatch = scriptContent.match(/function\s+mergeLiveProbeWindow\([^)]*\)\s*\{[\s\S]*?\n\}/)
  assert.ok(snapshotMatch && mergeMatch)

  const { mergeLiveProbeWindow } = new Function('PROBES', 'epochMillis', `
    ${snapshotMatch[0]}
    ${mergeMatch[0]}
    return { mergeLiveProbeWindow };
  `)(PROBES, epochMillis)

  assert.deepEqual(mergeLiveProbeWindow([], { ping_ct: 12 }, 'ping_', instant), [{ ts: instant, ct: 12 }])
  assert.deepEqual(
    mergeLiveProbeWindow([{ ts: instant - 1000, ct: 10 }], { ping_ct: 14 }, 'ping_', instant),
    [{ ts: instant - 1000, ct: 10 }, { ts: instant, ct: 14 }]
  )
  assert.deepEqual(
    mergeLiveProbeWindow([{ ts: instant, ct: 10 }], { ping_ct: 14, ping_cu: 22 }, 'ping_', instant),
    [{ ts: instant, ct: 14, cu: 22 }]
  )
  assert.deepEqual(
    mergeLiveProbeWindow([{ ts: instant + 1000, ct: 10 }], { ping_ct: 14 }, 'ping_', instant),
    [{ ts: instant + 1000, ct: 10 }]
  )
})

test('useMonitor initializes overviewFilters.order from theme_options, ThemeSettings supports 3-mode line count and format/reset, and all 7 locales match', async () => {
  const savedConfig = {
    is_public: true,
    authorization: true,
    theme_options: { sort_order: 'download', three_net_panel_count: 3, show_admin_link: true }
  }
  const previousFetch = globalThis.fetch
  const previousWindow = globalThis.window
  globalThis.window = { location: { origin: base, assign() {} } }
  globalThis.fetch = async url => {
    const pathname = new URL(url, base).pathname
    if (pathname === '/api/config') return Response.json(savedConfig)
    return Response.json({ servers: [] })
  }
  try {
    const monitor = createMonitor({ bases: [base] })
    await monitor.bootstrap()
    assert.equal(monitor.overviewFilters.order, 'download')
    assert.deepEqual(monitor.themeOptions.value, { sort_order: 'download', three_net_panel_count: 3, show_admin_link: true })

    let settings
    const app = createApp({ render: () => null }).provide(MonitorKey, monitor)
    app.runWithContext(() => { settings = useThemeSettings() })
    settings.update({ sort_order: 'upload', three_net_panel_count: 0 })
    assert.equal(monitor.overviewFilters.order, 'upload')
    assert.equal(monitor.themeOptions.value.three_net_panel_count, 0)
    settings.reset()
    assert.equal(monitor.overviewFilters.order, 'download')
    assert.equal(monitor.themeOptions.value.three_net_panel_count, 3)

    const settingsUrl = new URL('../src/components/ThemeSettings.vue', import.meta.url)
    const strippedSfc = readFileSync(settingsUrl, 'utf8').replace(/^\s*import\s+['"]\.\.\/detail\.css['"]\s*$/m, '')
    const { descriptor } = parse(strippedSfc, { filename: 'ThemeSettings.vue' })
    const compiledScript = compileScript(descriptor, { id: 'theme-settings-unit', inlineTemplate: false })
    const resolvedScript = compiledScript.content.replace(/from\s+['"]([^'"]+)['"]/g, (_, spec) => {
      const target = spec.startsWith('.') ? new URL(spec, settingsUrl).href : import.meta.resolve(spec)
      return `from ${JSON.stringify(target)}`
    })
    const mod = await import(`data:text/javascript;base64,${Buffer.from(resolvedScript).toString('base64')}`)
    let exposed
    const origSetup = mod.default.setup
    const Component = {
      ...mod.default,
      setup(props, ctx) {
        exposed = origSetup(props, ctx)
        return exposed
      },
      render: () => null
    }

    const testApp = createSSRApp({
      render: () => vueRuntime.h(Component, { open: false, settings })
    }).provide(MonitorKey, monitor)
    await renderToString(testApp)

    assert.ok(exposed)
    assert.equal(exposed.lineMode.value, 'custom')
    assert.equal(exposed.customLineCount.value, 3)
    exposed.onLineModeChange('default')
    assert.equal(monitor.themeOptions.value.three_net_panel_count, 'default')
    assert.equal(exposed.lineMode.value, 'default')
    exposed.onLineModeChange('0')
    assert.equal(monitor.themeOptions.value.three_net_panel_count, 0)
    assert.equal(exposed.lineMode.value, '0')
    exposed.onLineModeChange('custom')
    assert.equal(monitor.themeOptions.value.three_net_panel_count, 3)
    assert.equal(exposed.lineMode.value, 'custom')
    exposed.onCustomLineInput({ target: { value: '12' } })
    assert.equal(monitor.themeOptions.value.three_net_panel_count, 8)
    settings.reset()

    exposed.jsonText.value = '{"sort_order":"expiry","three_net_panel_count":"default"}'
    exposed.formatEditor()
    assert.equal(exposed.jsonError.value, '')
    assert.equal(exposed.jsonText.value, JSON.stringify({ sort_order: 'expiry', three_net_panel_count: 'default' }, null, 2))
    exposed.resetEditor()
    assert.equal(exposed.jsonText.value, JSON.stringify(normalizeThemeOptions(savedConfig.theme_options), null, 2))
    exposed.resetEditor()
    assert.equal(exposed.jsonText.value, JSON.stringify(normalizeThemeOptions({}), null, 2))

    const { t } = createApp({}).provide(MonitorKey, monitor).runWithContext(useLabels)
    const twKeys = Object.keys(additionalLabels['zh-TW']).sort()
    for (const { code } of LANGUAGES) {
      monitor.setLanguage(code)
      assert.notEqual(t('defaultLines'), 'defaultLines', `Expected defaultLines for ${code}`)
      assert.notEqual(t('customLineCount'), 'customLineCount', `Expected customLineCount for ${code}`)
      if (code !== 'zh' && code !== 'en') {
        assert.deepEqual(Object.keys(additionalLabels[code]).sort(), twKeys)
      }
    }
  } finally {
    globalThis.fetch = previousFetch
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})
