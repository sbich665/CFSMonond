<script setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch, watchEffect } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { version as themeVersion } from '../package.json'
import SiteMenu from './components/SiteMenu.vue'
import ThemeSettings from './components/ThemeSettings.vue'
import TurnstileGate from './components/TurnstileGate.vue'
import { useMonitor } from './composables/useMonitor.js'
import { useThemeSettings } from './composables/useThemeSettings.js'
import { adminUrl } from './utils/config.js'
import { useLabels } from './utils/i18n.js'
import { ID_LIMIT, subscribedIds } from './utils/live.js'

const emit = defineEmits(['loading-change', 'startup-error'])
const { runtime, sites, startup, showConnectionScreen, challenges, themeOptions, overviewFilters, bootstrap } = useMonitor()
const { t, locale } = useLabels()
const settings = useThemeSettings()
const route = useRoute()
const router = useRouter()
const configured = ref(false)
const settingsOpen = ref(false)
const sidebarVisible = ref(themeOptions.value.show_server_sidebar)
const media = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(media.matches)
const primary = computed(() => sites[0])
const siteName = computed(() => primary.value.config?.site_title || runtime.title || new URL(primary.value.base).hostname)
const authorized = computed(() => primary.value.config?.authorization === true)
const challenge = computed(() => challenges.value[0])
const overviewRoute = shallowRef(null)
const shareOverview = ref(false)
const dashboard = useTemplateRef('dashboard')
const detail = useTemplateRef('detail')
const detailOpen = computed(() => route.name === 'server')
const detailSiteIndex = computed(() => Number(route.query.site ?? 0))
const showStartup = computed(() => !startup.ready || showConnectionScreen.value)
const backgroundRoute = computed(() => detailOpen.value
  ? (shareOverview.value ? overviewRoute.value : null)
  : router.currentRoute.value)

watch(router.currentRoute, current => {
  shareOverview.value = false
  if (current.name === 'dashboard') overviewRoute.value = current
  if (current.name === 'server' && dashboard.value && overviewRoute.value) {
    const siteIndex = Number(current.query.site ?? 0)
    const rows = sites[siteIndex]?.list?.servers ?? []
    shareOverview.value = subscribedIds(rows).slice(0, ID_LIMIT).includes(String(current.params.id))
  }
}, { immediate: true })

function forwardReport(site, updates, timestamp) {
  if (shareOverview.value && detailSiteIndex.value === site.index) detail.value?.receiveUpdates(updates, timestamp)
}

function closeDetail() {
  if (overviewRoute.value && window.history.state?.back === overviewRoute.value.fullPath) router.back()
  else void router.replace({ name: 'dashboard' })
}

function changeSystem({ matches }) {
  systemDark.value = matches
}

watch(() => themeOptions.value.show_server_sidebar, visible => { sidebarVisible.value = visible })

function toggleSidebar() {
  sidebarVisible.value = !sidebarVisible.value
}

function selectServers(filter) {
  overviewFilters.server_group = filter?.field === 'server_group' ? filter.name : null
  overviewFilters.region = filter?.field === 'region' ? filter.name : null
  closeDetail()
}

watchEffect(() => {
  document.title = siteName.value
  document.documentElement.lang = locale.value === 'zh' ? 'zh-CN' : 'en'
  const choice = primary.value.config?.preferred_theme
  document.documentElement.dataset.theme = choice === 'dark' || (choice !== 'light' && systemDark.value) ? 'dark' : 'light'
  if (!authorized.value) settingsOpen.value = false
})

watchEffect(() => {
  if (startup.redirecting) return
  if (configured.value && !route.matched.length) startup.ready = true
  if (!startup.ready && startup.error) emit('startup-error', new Error(t(startup.error.message)))
  else emit('loading-change', !startup.ready || showConnectionScreen.value, showConnectionScreen.value && startup.ready)
}, { flush: 'post' })

onMounted(async () => {
  media.addEventListener('change', changeSystem)
  if (runtime.background) {
    try {
      const background = new URL(runtime.background, window.location.href)
      if (['http:', 'https:'].includes(background.protocol)) {
        document.body.style.setProperty('--aqua-custom-wallpaper', 'url(' + JSON.stringify(background.href) + ')')
      }
    } catch {
      // Invalid build configuration is rejected by Vite before publishing.
    }
  }
  await Promise.all([bootstrap(), router.isReady()])
  configured.value = true
})
onUnmounted(() => media.removeEventListener('change', changeSystem))
</script>

<template>
  <div class="aqua-window">
    <header class="aqua-toolbar">
      <div class="aqua-brand">
        <SiteMenu :admin-href="themeOptions.show_admin_link ? adminUrl(primary.base) : undefined" />
        <span>{{ siteName }}</span>
      </div>
      <button
        v-if="authorized" class="aqua-button" type="button"
        :aria-expanded="settingsOpen" aria-controls="aqua-settings"
        @click="settingsOpen = !settingsOpen"
      >{{ t('settings') }}</button>
    </header>
    <ThemeSettings v-if="authorized" v-show="settingsOpen" :settings="settings" />
    <Teleport to="#aqua-startup-gate" :disabled="!showStartup">
      <TurnstileGate v-if="challenge && (showStartup || !detailOpen)" :key="challenge.base" :challenge="challenge" />
    </Teleport>
    <RouterView v-if="configured && backgroundRoute" :route="backgroundRoute" v-slot="{ Component, route }">
      <div v-if="Component" class="aqua-layout">
        <main class="aqua-main">
          <component :is="Component" :key="route.fullPath" ref="dashboard"
            :forward-reports="detailOpen && shareOverview" @server-report="forwardReport"
          />
        </main>
      </div>
      <p v-else class="aqua-state" role="alert">{{ t('loadError') }} · {{ route.path }}</p>
    </RouterView>
    <RouterView v-if="configured && detailOpen" v-slot="{ Component, route }">
      <component :is="Component" :key="route.fullPath" ref="detail" :shared="shareOverview"
        :visible="!showStartup" :sidebar-visible="sidebarVisible" @toggle-sidebar="toggleSidebar"
        @close="closeDetail" @select="selectServers" @resume-shared="dashboard?.resume($event)"
      >
        <TurnstileGate v-if="challenge && !showStartup" :key="challenge.base" :challenge="challenge" />
      </component>
    </RouterView>
    <footer class="aqua-footer">
      <a
        href="https://github.com/huilang-me/CF-Server-Monitor/" target="_blank" rel="noopener noreferrer"
        :title="primary.config?.version || undefined"
      >Powered by CF-Server-Monitor</a>
      <span class="aqua-footer-version">CFSMonond v{{ themeVersion }}</span>
    </footer>
  </div>
</template>
