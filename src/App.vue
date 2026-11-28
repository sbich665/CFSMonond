<script setup>
import { computed, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { version as themeVersion } from '../package.json'
import ServerSidebar from './components/ServerSidebar.vue'
import ThemeSettings from './components/ThemeSettings.vue'
import TurnstileGate from './components/TurnstileGate.vue'
import { useMonitor } from './composables/useMonitor.js'
import { useThemeSettings } from './composables/useThemeSettings.js'
import { adminUrl } from './utils/config.js'
import { useLabels } from './utils/i18n.js'

const emit = defineEmits(['ready', 'startup-error'])
const { runtime, sites, startup, challenges, themeOptions, overviewFilters, bootstrap } = useMonitor()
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
  void router.push({ name: 'dashboard' })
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
  if (startup.ready) emit('ready')
  else if (startup.error) emit('startup-error', new Error(t(startup.error.message)))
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
        <span class="aqua-rack" aria-hidden="true"><i></i><i></i><i></i></span>
        <span>{{ siteName }}</span>
      </div>
      <button
        v-if="authorized" class="aqua-button" type="button"
        :aria-expanded="settingsOpen" aria-controls="aqua-settings"
        @click="settingsOpen = !settingsOpen"
      >{{ t('settings') }}</button>
      <a v-if="themeOptions.show_admin_link" class="aqua-button" :href="adminUrl(primary.base)">{{ t('admin') }}</a>
    </header>
    <ThemeSettings v-if="authorized" v-show="settingsOpen" :settings="settings" />
    <Teleport to="#aqua-startup-gate" :disabled="startup.ready">
      <TurnstileGate v-if="challenge" :key="challenge.base" :challenge="challenge" />
    </Teleport>
    <RouterView v-if="configured" v-slot="{ Component, route }">
      <div v-if="Component" class="aqua-layout">
        <ServerSidebar v-if="route.name === 'server'" v-show="sidebarVisible" @select="selectServers" />
        <main class="aqua-main">
          <component :is="Component" :key="route.fullPath"
            v-bind="route.name === 'server' ? { sidebarVisible, onToggleSidebar: toggleSidebar } : {}"
          />
        </main>
      </div>
      <p v-else class="aqua-state" role="alert">{{ t('loadError') }} · {{ route.path }}</p>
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
