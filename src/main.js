import { createApp } from 'vue'
import App from './App.vue'
import { createMonitor, MonitorKey } from './composables/useMonitor.js'
import { router } from './router/index.js'
import { readRuntime } from './utils/config.js'
import './theme.css'

export function mount(events) {
  const runtime = readRuntime()
  createApp(App, events).provide(MonitorKey, createMonitor(runtime)).use(router).mount('#app')
}
