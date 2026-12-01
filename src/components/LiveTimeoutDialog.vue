<script setup>
import { onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'
import { useLabels } from '../utils/i18n.js'

defineProps({ minutes: { type: Number, required: true }, source: String })
defineEmits(['resume', 'stay-disconnected'])

const { t } = useLabels()
const dialog = useTemplateRef('dialog')
const titleId = useId()
const descriptionId = useId()

onMounted(() => dialog.value.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <Teleport to="#cfs-aqua">
    <dialog ref="dialog" class="aqua-panel aqua-live-prompt" role="alertdialog"
      :aria-labelledby="titleId" :aria-describedby="descriptionId"
      @cancel.prevent="$emit('stay-disconnected')"
    >
      <h2 :id="titleId">{{ t('liveTimeoutTitle') }}</h2>
      <p v-if="source">{{ source }}</p>
      <p :id="descriptionId">{{ t('liveTimeoutMessage', { minutes }) }}</p>
      <div class="aqua-page-controls">
        <button class="aqua-button" type="button" autofocus @click="$emit('stay-disconnected')">{{ t('stayDisconnected') }}</button>
        <button class="aqua-button aqua-button-primary aqua-live-resume" type="button" @click="$emit('resume')">{{ t('keepConnected') }}</button>
      </div>
    </dialog>
  </Teleport>
</template>
