<script setup>
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watchPostEffect } from 'vue'
import DetailFieldPanels from '../components/DetailFieldPanels.vue'
import DetailSnapshot from '../components/DetailSnapshot.vue'
import LiveStatus from '../components/LiveStatus.vue'
import LiveTimeoutDialog from '../components/LiveTimeoutDialog.vue'
import MetricsChart from '../components/MetricsChart.vue'
import SiteLoginNotice from '../components/SiteLoginNotice.vue'
import { useServerDetail } from '../composables/useServerDetail.js'
import { REALTIME_HOURS, buildDetailCharts } from '../utils/detailTrends.js'
import { useLabels } from '../utils/i18n.js'
import '../detail.css'

const props = defineProps({ shared: Boolean, visible: Boolean })
const emit = defineEmits(['close', 'resume-shared'])

const { t, locale } = useLabels()
const dialog = useTemplateRef('dialog')
const {
  sites, site, server, serverTitle, points, range, realtime, canUseRange, gap,
  currentError, historyError, fetchingHistory, socketState, timeoutSite,
  now, online, live, switches, receiveUpdates, subscribe, loadHistory, resumeTimedOut, stayDisconnected
} = useServerDetail(props, emit)

defineExpose({ receiveUpdates })

const loadingDialog = computed(() => !server.value && !currentError.value)
const charts = computed(() => buildDetailCharts({
  server: server.value, points: points.value, switches: switches.value, locale: locale.value, t
}))

watchPostEffect(() => {
  const target = dialog.value
  if (!target || target.open === props.visible) return
  if (props.visible) target.showModal()
  else target.close()
})

function closeOnEscape(event) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || !dialog.value?.open || timeoutSite.value) return
  event.preventDefault()
  emit('close')
}

function clockLabel(hours) {
  if (hours === REALTIME_HOURS) return t('tenMinutes')
  if (hours === 0.5) return t('thirtyMinutes')
  return hours >= 24 ? t('days', { days: hours / 24 }) : t('hours', { hours })
}

onMounted(() => document.addEventListener('keydown', closeOnEscape))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', closeOnEscape)
  dialog.value?.close()
})
</script>

<template>
  <dialog ref="dialog" class="aqua-detail-window" :class="{ 'is-loading': loadingDialog }"
    aria-labelledby="aqua-detail-title" closedby="none" @cancel.prevent>
    <header class="aqua-detail-header">
      <button type="button" class="aqua-detail-close" autofocus :aria-label="t('closeDetails')" :title="t('closeDetails')" @click="emit('close')"></button>
      <h1 id="aqua-detail-title" :title="serverTitle">{{ serverTitle }}</h1>
    </header>
    <div class="aqua-detail-scroll">
      <slot />
      <LiveStatus v-if="!shared || visible" :state="socketState" :source="sites.length > 1 && site ? site.base : ''" @resume="subscribe(true)" />
      <p v-if="currentError" class="aqua-state" role="alert">{{ currentError === 'loadError' ? t('loadError') : t('loadError') + ' · ' + t(currentError) }}</p>
      <div v-else-if="loadingDialog" class="aqua-detail-loading" role="status">
        <p class="aqua-detail-loading-text">{{ t('loadingServer', { name: serverTitle }) }}</p>
        <div class="aqua-detail-loading-track" aria-hidden="true"></div>
      </div>
      <SiteLoginNotice :site="site" />
      <template v-if="server">
        <DetailSnapshot :server="server" :online="online" :now="now" :live="live" :switches="switches" />
        <section class="aqua-detail-history" aria-labelledby="aqua-detail-history-title">
          <div class="aqua-detail-history-bar">
            <div class="aqua-detail-history-heading">
              <h2 id="aqua-detail-history-title" :title="t('history')">{{ t('history') }}</h2>
              <span v-if="!(live && online)" class="aqua-detail-last-report" :title="t('last_updated')">{{ t('last_updated') }}</span>
              <span v-else-if="realtime" class="aqua-status"><i class="aqua-lamp"></i>{{ t('live') }}</span>
            </div>
            <label class="aqua-range-label">
              <span :title="t('range')">{{ t('range') }}</span>
              <select class="aqua-button aqua-range" :value="range" @change="loadHistory(Number($event.target.value))">
                <option v-for="hours of canUseRange" :key="hours" :value="hours">{{ clockLabel(hours) }}</option>
              </select>
            </label>
          </div>
          <p v-if="fetchingHistory" class="aqua-state" role="status">{{ t('loading') }}</p>
          <p v-else-if="historyError" class="aqua-state" role="alert">{{ t('loadError') }} · {{ t(historyError) }}</p>
          <div v-else class="aqua-history-charts">
            <MetricsChart v-for="{ key, title, unit, max, integer, rightInteger, series } of charts" :key="key" :data-metric="key"
              :title="title" :unit="unit" :max="max" :integer="integer" :right-integer="rightInteger"
              :series="series" :hours="range" :gap="gap"
            />
          </div>
        </section>
        <DetailFieldPanels :server="server" :switches="switches" />
      </template>
    </div>
  </dialog>
  <LiveTimeoutDialog v-if="!shared && timeoutSite && timeoutSite.index === site?.index" :minutes="Number(site.config.frontend_ws_timeout_minutes)"
    :source="sites.length > 1 && site ? site.base : ''"
    @resume="resumeTimedOut" @stay-disconnected="stayDisconnected(site)"
  />
</template>
