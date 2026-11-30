<script setup>
import { useLabels } from '../utils/i18n.js'
import { useMonitor } from '../composables/useMonitor.js'

defineProps({ state: String, source: String })
defineEmits(['resume'])
const { t } = useLabels()
const { showStartup } = useMonitor()
</script>

<template>
  <Teleport v-if="showStartup ? state === 'disconnected' : ['connecting', 'reconnecting', 'stopped', 'disconnected', 'limited'].includes(state)"
    to="#aqua-startup-connection" :disabled="!showStartup">
    <div class="aqua-state aqua-live-status">
      <p role="status">{{ source ? source + ' · ' : '' }}{{ t(state) }}</p>
      <button v-if="state === 'stopped' || state === 'disconnected'" class="aqua-button" type="button" @click="$emit('resume')">{{ t('retryConnection') }}</button>
    </div>
  </Teleport>
</template>
