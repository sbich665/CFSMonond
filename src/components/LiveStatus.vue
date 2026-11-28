<script setup>
import { useLabels } from '../utils/i18n.js'

defineProps({ state: String, source: String })
defineEmits(['resume'])
const { t } = useLabels()
</script>

<template>
  <div v-if="state && !['live', 'idle', 'paused'].includes(state)" class="aqua-state aqua-live-status">
    <p role="status">{{ source ? source + ' · ' : '' }}{{ t(state) }}</p>
    <button v-if="state === 'stopped' || state === 'disconnected'" class="aqua-button" type="button" @click="$emit('resume')">{{ t('retryConnection') }}</button>
  </div>
</template>
