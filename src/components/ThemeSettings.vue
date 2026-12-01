<script setup>
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useMonitor } from '../composables/useMonitor.js'
import { isPlainObject } from '../utils/config.js'
import { useLabels } from '../utils/i18n.js'
import '../detail.css'

const props = defineProps({
  open: Boolean,
  settings: { type: Object, required: true }
})
const emit = defineEmits(['close'])
const { themeOptions } = useMonitor()
const { t } = useLabels()
const dialog = useTemplateRef('dialog')

const jsonText = ref('')
const jsonError = ref('')
const jsonDirty = ref(false)
let lastSyncedJson = ''

watchPostEffect(() => {
  const target = dialog.value
  if (!target || target.open === props.open) return
  if (props.open) target.showModal()
  else target.close()
})

function closeOnEscape(event) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || !dialog.value?.open) return
  event.preventDefault()
  emit('close')
}

onMounted(() => document.addEventListener('keydown', closeOnEscape))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', closeOnEscape)
  dialog.value?.close()
})

function syncFromOptions(options) {
  const serialized = JSON.stringify(options ?? {}, null, 2)
  if (!jsonDirty.value || serialized !== lastSyncedJson) {
    jsonText.value = serialized
    jsonError.value = ''
    jsonDirty.value = false
  }
  lastSyncedJson = serialized
}

watch(themeOptions, syncFromOptions, { immediate: true, deep: true })

function parseJsonObject() {
  let parsed
  try {
    parsed = JSON.parse(jsonText.value)
  } catch {
    jsonError.value = t('invalidJson')
    return null
  }
  if (!isPlainObject(parsed)) {
    jsonError.value = t('jsonMustBeObject')
    return null
  }
  jsonError.value = ''
  return parsed
}

function onInput(event) {
  jsonText.value = event.target.value
  jsonDirty.value = true
  if (jsonError.value) jsonError.value = ''
}

function formatEditor() {
  const parsed = parseJsonObject()
  if (!parsed) return
  jsonText.value = JSON.stringify(parsed, null, 2)
}

function resetEditor() {
  jsonDirty.value = false
  jsonError.value = ''
  syncFromOptions(themeOptions.value)
}

async function applyEditor() {
  const parsed = parseJsonObject()
  if (!parsed) return
  jsonDirty.value = false
  await props.settings.replace(parsed)
}
</script>

<template>
  <dialog ref="dialog" id="aqua-settings" class="aqua-detail-window aqua-settings-window" aria-labelledby="aqua-settings-title" closedby="none" @cancel.prevent>
    <header class="aqua-detail-header">
      <button type="button" class="aqua-detail-close" autofocus aria-label="Close" title="Close" @click="emit('close')"></button>
      <h1 id="aqua-settings-title" :title="t('settings')">{{ t('settings') }}</h1>
    </header>
    <div class="aqua-detail-scroll">
      <div class="aqua-panel-heading">
        <span class="aqua-setting-status" role="status">{{ t(settings.status.value || 'autoSave') }}</span>
      </div>
      <div class="aqua-setting-fields">
        <label>
          <span>{{ t('speedOrder') }}</span>
          <select class="aqua-button" :value="themeOptions.speed_order" @change="settings.update({ speed_order: $event.target.value })">
            <option value="upload-first">{{ t('uploadFirst') }}</option>
            <option value="download-first">{{ t('downloadFirst') }}</option>
          </select>
        </label>
        <label>
          <span>{{ t('lineCount') }}</span>
          <select class="aqua-button" :value="themeOptions.three_net_panel_count" @change="settings.update({ three_net_panel_count: Number($event.target.value) })">
            <option :value="0">{{ t('hideLines') }}</option>
            <option v-for="count in 8" :key="count" :value="count">{{ count }}</option>
          </select>
        </label>
        <label class="aqua-setting-check">
          <input type="checkbox" :checked="themeOptions.show_admin_link" @change="settings.update({ show_admin_link: $event.target.checked })">
          <span>{{ t('adminLink') }}</span>
        </label>
        <button v-if="settings.status.value === 'saveFailed'" class="aqua-button" type="button" @click="settings.retry">{{ t('retry') }}</button>
      </div>
      <div class="aqua-setting-json">
        <div class="aqua-setting-json-bar">
          <label for="aqua-theme-json">{{ t('themeOptionsJson') }}</label>
          <div class="aqua-setting-json-actions">
            <button class="aqua-button" type="button" @click="formatEditor">{{ t('formatJson') }}</button>
            <button class="aqua-button" type="button" @click="resetEditor">{{ t('resetJson') }}</button>
            <button class="aqua-button aqua-button-primary" type="button" @click="applyEditor">{{ t('applyJson') }}</button>
          </div>
        </div>
        <textarea
          id="aqua-theme-json"
          class="aqua-json-editor"
          rows="6"
          spellcheck="false"
          :value="jsonText"
          :aria-invalid="Boolean(jsonError)"
          :aria-describedby="jsonError ? 'aqua-theme-json-error' : undefined"
          @input="onInput"
        ></textarea>
        <p v-if="jsonError" id="aqua-theme-json-error" class="aqua-setting-error" role="alert">{{ jsonError }}</p>
      </div>
    </div>
  </dialog>
</template>
