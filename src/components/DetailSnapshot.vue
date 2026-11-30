<script setup>
import { computed } from 'vue'
import { useLabels } from '../utils/i18n.js'
import { bytes, capacityLabel, epochMillis, expiryInfo, fieldText, format, gpuDevices, number, percent, percentLabel, reportTimestamp, timeLabel } from '../utils/metrics.js'

const props = defineProps({
  server: { type: Object, required: true }, now: { type: Number, required: true },
  online: Boolean, live: Boolean, switches: { type: Object, required: true }
})
const { t, billingUnit } = useLabels()
const cpu = computed(() => {
  const cores = number(props.server.cpu_cores)
  return [cores > 0 ? format(cores, ' ' + t('cores')) : '', fieldText(props.server.cpu_info)].filter(Boolean).join(' · ')
})
const identity = computed(() => [
  ['architecture', props.server.arch], ['CPU', cpu.value],
  ['os', props.server.os], ['kernel_version', props.server.kernel_version]
])
const capacities = computed(() => [
  ['memory', 'ram'], ['swap', 'swap'], ['disk', 'disk']
].flatMap(([label, key]) => {
  const used = number(props.server[key + '_used'])
  const total = number(props.server[key + '_total'])
  if (label === 'swap' && !(total > 0)) return []
  return [{ label, capacity: capacityLabel(used, total, 1024 ** 2) || '—', usage: percent(used, total) }]
}))
const boot = computed(() => epochMillis(props.server.boot_time))
const graphics = computed(() => gpuDevices(props.server.gpu_info).map(gpu => ({
  ...gpu,
  readings: [
    ['gpuId', gpu.id],
    ['gpuUsage', gpu.info === null ? '' : format(gpu.info, '%')],
    ['gpuMemory', capacityLabel(gpu.mem_used, gpu.mem_total, 1024 ** 2)],
    ['gpuClock', gpu.sm_clock === null ? '' : format(gpu.sm_clock, ' MHz')],
    ['gpuPower', gpu.power === null ? '' : format(gpu.power, ' W')]
  ].filter(([, reading]) => reading)
})))
const gpuNames = computed(() => graphics.value.map(gpu => gpu.label).join(' / '))
const lastReport = computed(() => reportTimestamp(props.server))
const bootLabel = computed(() => timeLabel(boot.value))
const lastReportLabel = computed(() => timeLabel(lastReport.value))
const loadAverage = computed(() => props.server.load_avg || props.server.load || '—')
const uptime = computed(() => {
  const stop = props.online && props.live ? props.now : lastReport.value
  if (boot.value === null || stop === null || stop < boot.value) return '—'
  const minutes = Math.floor((stop - boot.value) / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor(minutes / 60) % 24
  return [days && t('days', { days }), (days || hours) && t('hours', { hours }), t('minutes', { minutes: minutes % 60 })]
    .filter(Boolean).join(' ')
})
const uptimeTitle = computed(() => (!props.live || !props.online) && lastReport.value
  ? uptime.value + ' · ' + t('uptimeAtLastReport')
  : uptime.value)
const transfer = computed(() => [
  ['realtimeNetwork', 'net_out_speed', 'net_in_speed', '/s'],
  ...(props.switches.show_tf === false ? [] : [
    ['bootTraffic', 'net_tx', 'net_rx', ''], ['periodTraffic', 'net_tx_monthly', 'net_rx_monthly', '']
  ])
].map(([label, up, down, unit]) => [label, bytes(props.server[up], unit), bytes(props.server[down], unit)]))
const fee = computed(() => {
  if (props.switches.show_price === false) return ''
  const { price, currency, billing_cycle: cycle } = props.server
  const amount = number(price)
  if (amount === 0 || amount === -1) return t('free')
  if (amount === null || amount < 0) return ''
  const priceLabel = [currency, String(price).trim()].filter(Boolean).join(' ')
  return cycle ? `${priceLabel} / ${billingUnit(cycle)}` : priceLabel
})
const expiry = computed(() => props.switches.show_expire === false ? null : expiryInfo(props.server.expire_date, props.now))
const expiryText = computed(() => {
  const days = expiry.value?.days
  if (days === undefined) return ''
  return days === 0 ? t('expiresToday') : t(days > 0 ? 'daysLeft' : 'daysPast', { days: Math.abs(days) })
})
const autoRenewal = computed(() => {
  if (props.switches.show_expire === false) return ''
  const flag = props.server.auto_renewal
  if (flag === true || flag === 1 || flag === '1') return t('enabled')
  if (flag === false || flag === 0 || flag === '0') return t('disabled')
  return ''
})
</script>

<template>
  <div class="aqua-detail-snapshot">
    <section class="aqua-panel aqua-detail-card" data-section="identity">
      <h2 :title="t('serverBasics')">{{ t('serverBasics') }}</h2>
      <dl class="aqua-detail-spec">
        <div>
          <dt :title="t('serverStatus')">{{ t('serverStatus') }}</dt>
          <dd :title="t(online ? 'online' : 'offline')"><span class="aqua-status"><i class="aqua-lamp" :class="{ 'is-offline': !online }"></i>{{ t(online ? 'online' : 'offline') }}</span></dd>
        </div>
        <div v-for="[label, value] of identity" :key="label">
          <dt :title="t(label)">{{ t(label) }}</dt><dd :title="value || undefined">{{ value || '—' }}</dd>
        </div>
        <div v-if="gpuNames"><dt>GPU</dt><dd :title="gpuNames">{{ gpuNames }}</dd></div>
        <div>
          <dt :title="t('boot')">{{ t('boot') }}</dt>
          <dd :title="bootLabel"><time v-if="boot" :datetime="new Date(boot).toISOString()">{{ bootLabel }}</time><span v-else>—</span></dd>
        </div>
        <div v-if="!online && lastReport">
          <dt :title="t('lastSeen')">{{ t('lastSeen') }}</dt>
          <dd :title="lastReportLabel"><time :datetime="new Date(lastReport).toISOString()">{{ lastReportLabel }}</time></dd>
        </div>
        <div v-if="lastReport">
          <dt :title="t('agentLastReport')">{{ t('agentLastReport') }}</dt>
          <dd :title="lastReportLabel"><time :datetime="new Date(lastReport).toISOString()">{{ lastReportLabel }}</time></dd>
        </div>
      </dl>
    </section>
    <section class="aqua-panel aqua-detail-card" data-section="resources">
      <h2 :title="t('resourceUsage')">{{ t('resourceUsage') }}</h2>
      <dl class="aqua-detail-spec">
        <div v-for="{ label, capacity, usage } of capacities" :key="label">
          <dt :title="t(label)">{{ t(label) }}</dt><dd :title="capacity">{{ capacity }}</dd>
          <dd v-if="usage !== null" class="aqua-detail-gauge">
            <progress :value="usage" max="100" :aria-label="t(label)"></progress><span>{{ percentLabel(usage) }}</span>
          </dd>
        </div>
        <div><dt :title="t('load_avg')">{{ t('load_avg') }}</dt><dd :title="loadAverage">{{ loadAverage }}</dd></div>
        <div><dt :title="t('uptime')">{{ t('uptime') }}</dt><dd :title="uptimeTitle">{{ uptime }}</dd></div>
      </dl>
    </section>
    <section class="aqua-panel aqua-detail-card" data-section="network">
      <h2 :title="t('networkAndBilling')">{{ t('networkAndBilling') }}</h2>
      <div class="aqua-detail-network-scroll">
        <table class="aqua-detail-network">
          <tbody>
            <tr v-for="[label, up, down] of transfer" :key="label">
              <th scope="row"><span :title="t(label)">{{ t(label) }}</span></th>
              <td v-for="[direction, arrow, reading] of [['up', '⬆️', up], ['down', '⬇️', down]]" :key="direction">
                <span class="aqua-detail-transfer" :title="t(direction)">
                  <span class="aqua-emoji-arrow" aria-hidden="true">{{ arrow }}</span>
                  <span class="aqua-sr-only">{{ t(direction) }} </span>
                  <span :title="reading">{{ reading }}</span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <dl v-if="fee || expiry || autoRenewal" class="aqua-detail-spec">
        <div v-if="fee"><dt :title="t('fee')">{{ t('fee') }}</dt><dd :title="fee">{{ fee }}</dd></div>
        <div v-if="expiry">
          <dt :title="t('expire_date')">{{ t('expire_date') }}</dt>
          <dd class="aqua-detail-expiry" :title="expiry.date + ' ' + expiryText"><time :datetime="expiry.date">{{ expiry.date }}</time><small>{{ expiryText }}</small></dd>
        </div>
        <div v-if="autoRenewal"><dt :title="t('auto_renewal')">{{ t('auto_renewal') }}</dt><dd :title="autoRenewal">{{ autoRenewal }}</dd></div>
      </dl>
    </section>
    <section v-if="graphics.length" class="aqua-panel aqua-detail-card" data-section="gpu">
      <h2 :title="t('gpuInformation')">{{ t('gpuInformation') }}</h2>
      <div class="aqua-detail-gpu-list">
        <div v-for="gpu of graphics" :key="gpu.key" class="aqua-detail-gpu-device">
          <h3 :title="gpu.label">{{ gpu.label }}</h3>
          <dl v-if="gpu.readings.length" class="aqua-detail-gpu-readings">
            <div v-for="[label, value] of gpu.readings" :key="label">
              <dt :title="t(label)">{{ t(label) }}</dt><dd :title="value">{{ value }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  </div>
</template>
