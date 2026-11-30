<script setup>
import { computed, onUnmounted, provide, ref, useTemplateRef, watch, watchPostEffect } from 'vue'
import LiveStatus from '../components/LiveStatus.vue'
import LiveTimeoutDialog from '../components/LiveTimeoutDialog.vue'
import OverviewSummary from '../components/OverviewSummary.vue'
import ServerCard from '../components/ServerCard.vue'
import { useMonitor, canRead } from '../composables/useMonitor.js'
import { ReportClockKey, createBatchBuffer, useConnections, usePageActivity } from '../composables/usePageActivity.js'
import { adminUrl } from '../utils/config.js'
import { useLabels } from '../utils/i18n.js'
import { subscribedIds, ID_LIMIT } from '../utils/live.js'
import { fieldText, OFFLINE_AFTER_MS, reportTimestamp, sortOverviewEntries } from '../utils/metrics.js'

const props = defineProps({ forwardReports: Boolean })
const emit = defineEmits(['server-report'])
defineExpose({ resume: site => subscribe(site, true) })

const { sites, startup, showStartup, entries, serverGroups, serverRegions, overviewFilters, login, list, themeOptions } = useMonitor()
const { t } = useLabels()
const search = ref('')
const sortOptions = [
  ['default', 'defaultOrder'], ['trafficUsed', 'sortTrafficUsed'], ['trafficPercent', 'sortTrafficPercent'],
  ['upload', 'sortUpload'], ['download', 'sortDownload'], ['expiry', 'sortExpiry']
]
const now = ref(Date.now())
const reportClock = ref(now.value)
provide(ReportClockKey, reportClock)
const { states, timeoutSite, prepare, connect, disconnect, showSnapshot, refreshTimedOut, stayDisconnected } = useConnections()
let alive = true
let clock
let reportTimer

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  const { server_group: group, region, order } = overviewFilters
  const matches = entries.value.filter(({ row }) => (group === null || fieldText(row.server_group) === group) &&
    (region === null || fieldText(row.region) === region) &&
    [row.name, row.region, row.server_group, row.os, row.tags].some(value => String(value ?? '').toLowerCase().includes(query)))
  return sortOverviewEntries(matches, order, now.value)
})
const loading = computed(() => sites.some(site => Boolean(site.listInFlight)))
const cardGrid = useTemplateRef('cardGrid')
const firstCardKey = computed(() => {
  const first = filtered.value[0]
  return first ? first.site.index + ':' + first.row.id : null
})

watchPostEffect(onCleanup => {
  // Inline-size containment disables row subgrid. Measure one of the equal-width cards instead.
  if (firstCardKey.value === null) return
  const grid = cardGrid.value
  const card = grid?.firstElementChild
  if (!card) return
  let previousWidth
  const observer = new ResizeObserver(([{ contentRect }]) => {
    const width = contentRect.width
    if (!width || width === previousWidth) return
    previousWidth = width
    grid.style.setProperty('--aqua-card-unit', width / 100 + 'px')
  })
  observer.observe(card)
  onCleanup(() => observer.disconnect())
})

watch([serverGroups, serverRegions], ([groups, regions]) => {
  if (overviewFilters.server_group !== null && !groups.includes(overviewFilters.server_group)) overviewFilters.server_group = null
  if (overviewFilters.region !== null && !regions.includes(overviewFilters.region)) overviewFilters.region = null
})

function updateClock() {
  clearTimeout(clock)
  if (document.hidden) return
  now.value = Date.now()
  const midnight = new Date(now.value)
  midnight.setHours(24, 0, 0, 0)
  const next = entries.value.reduce((earliest, { row }) => {
    const last = reportTimestamp(row)
    const expiry = last === null ? 0 : last + OFFLINE_AFTER_MS
    return expiry > now.value ? Math.min(earliest, expiry) : earliest
  }, midnight.getTime())
  clock = setTimeout(updateClock, next - now.value)
}
watch(entries, updateClock)

const batch = createBatchBuffer(items => {
  const updates = new Map()
  for (const { site, id, patch } of items) {
    if (!updates.has(site)) updates.set(site, new Map())
    updates.get(site).set(id, patch)
  }
  for (const [site, patches] of updates) {
    if (!site.list) continue
    site.list = { ...site.list, servers: site.list.servers.map(row => {
      const patch = patches.get(String(row.id))
      return patch ? { ...row, ...patch } : row
    }) }
  }
})

function subscribe(site, userInitiated = false) {
  if (!site.list || !alive || document.hidden) return
  const ids = subscribedIds(site.list.servers)
  const allowed = new Set(ids.slice(0, ID_LIMIT))
  let rows = new Map()
  let previous
  connect(site, 'all', ids, (updates, messageTimestamp) => {
    if (props.forwardReports) emit('server-report', site, updates, messageTimestamp)
    const listRows = site.list?.servers
    if (previous !== listRows) {
      previous = listRows
      rows = new Map((listRows ?? []).map(row => [String(row.id), row]))
    }
    for (const update of updates) {
      const id = String(update?.serverId ?? '')
      const row = rows.get(id)
      if (row && allowed.has(id)) batch.add(site, row, update, messageTimestamp)
    }
  }, userInitiated)
}

async function resumeTimedOut(site) {
  if (await refreshTimedOut(site, () => list(site, true))) subscribe(site)
}

async function activate(refresh = false) {
  updateClock()
  reportClock.value = now.value
  reportTimer = setInterval(() => { reportClock.value = Date.now() }, 1000)
  const readable = sites.filter(canRead)
  if (!readable.length && sites.length === 1 && sites[0].config && !canRead(sites[0])) {
    login(sites[0].base)
    return
  }
  await Promise.all(readable.map(async site => {
    prepare(site)
    await list(site, refresh)
    if (!alive || document.hidden) return
    if (site.list) subscribe(site)
    else states.delete(site.index)
  }))
  if (!alive || startup.ready || startup.redirecting) return
  if (readable.some(site => site.list) || sites.some(site => site.config && !canRead(site))) showSnapshot()
  else startup.error = readable[0]?.listError || sites.find(site => site.configError)?.configError
}

function suspend() {
  clearTimeout(clock)
  clearInterval(reportTimer)
  batch.clear()
  disconnect()
}

usePageActivity({ start: activate, resume: () => activate(true), suspend })
onUnmounted(() => { alive = false })
</script>

<template>
  <h1 id="aqua-overview-heading" class="aqua-sr-only">{{ t('overview') }}</h1>
  <div class="aqua-overview-toolbar" role="search" aria-labelledby="aqua-overview-heading">
    <label class="aqua-overview-picker">
      <span>{{ t('server_group') }}</span>
      <select id="aqua-overview-group" v-model="overviewFilters.server_group" class="aqua-button">
        <option :value="null">{{ t('allGroups') }}</option>
        <option v-for="name of serverGroups" :key="name" :value="name">{{ name || t('ungrouped') }}</option>
      </select>
    </label>
    <label class="aqua-overview-picker">
      <span>{{ t('registrationRegion') }}</span>
      <select id="aqua-overview-region" v-model="overviewFilters.region" class="aqua-button">
        <option :value="null">{{ t('allRegions') }}</option>
        <option v-for="name of serverRegions" :key="name" :value="name">{{ name }}</option>
      </select>
    </label>
    <label class="aqua-overview-picker">
      <span>{{ t('sortBy') }}</span>
      <select id="aqua-overview-order" v-model="overviewFilters.order" class="aqua-button">
        <option v-for="[order, label] of sortOptions" :key="order" :value="order">{{ t(label) }}</option>
      </select>
    </label>
    <input v-model="search" class="aqua-search" type="search" :placeholder="t('search')" :aria-label="t('search')">
  </div>
  <OverviewSummary :now="now" />
  <Teleport to="#cfs-aqua">
    <div v-show="!showStartup && !forwardReports" class="aqua-overview-notices">
      <template v-for="site of sites" :key="site.index">
        <p v-if="site.configError || site.listError" class="aqua-state" role="alert">
          {{ site.base }} · {{ t('loadError') }} · {{ t((site.configError || site.listError).message) }}
        </p>
        <p v-else-if="site.config && !canRead(site)" class="aqua-state">
          {{ site.base }} · {{ t('loginRequired') }} <a v-if="themeOptions.show_admin_link" :href="adminUrl(site.base)">{{ t('admin') }}</a>
        </p>
        <LiveStatus v-if="canRead(site)" :state="states.get(site.index)" :source="sites.length > 1 ? site.base : ''" @resume="subscribe(site, true)" />
      </template>
      <p v-if="loading && !entries.length" class="aqua-state" role="status">{{ t('loading') }}</p>
    </div>
  </Teleport>
  <LiveTimeoutDialog v-if="timeoutSite" :key="timeoutSite.index"
    :minutes="Number(timeoutSite.config.frontend_ws_timeout_minutes)" :source="sites.length > 1 ? timeoutSite.base : ''"
    @resume="resumeTimedOut(timeoutSite)" @stay-disconnected="stayDisconnected(timeoutSite)"
  />
  <p v-if="!filtered.length && (!loading || entries.length)" class="aqua-empty">{{ t('empty') }}</p>
  <div v-if="filtered.length" ref="cardGrid" class="aqua-server-grid">
    <ServerCard v-for="{ row, site } of filtered" :key="site.index + ':' + row.id" :row="row" :site="site" :now="now" />
  </div>
</template>
