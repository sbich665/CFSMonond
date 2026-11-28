<script setup>
import { useLabels } from '../utils/i18n.js'

defineProps({ state: String, source: String })
defineEmits(['resume'])
const { t } = useLabels()
</script>

<template>
  <Teleport v-if="['stopped', 'disconnected', 'limited'].includes(state)" to="#aqua-startup-connection" :disabled="state !== 'disconnected'">
    <div class="aqua-state aqua-live-status">
      <p role="status">{{ source ? source + ' · ' : '' }}{{ t(state) }}</p>
      <button v-if="state !== 'limited'" class="aqua-button" type="button" @click="$emit('resume')">{{ t('retryConnection') }}</button>
    </div>
  </Teleport>
</template>
