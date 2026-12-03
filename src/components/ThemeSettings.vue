<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch, watchPostEffect } from 'vue'
import { useMonitor } from '../composables/useMonitor.js'
import { isPlainObject, normalizeThemeOptions, SORT_ORDERS } from '../utils/config.js'
import { useLabels } from '../utils/i18n.js'
import '../detail.css'

const props = defineProps({
  open: Boolean,
  settings: { type: Object, required: true }
})
const emit = defineEmits(['close'])
const { sites, themeOptions } = useMonitor()
const { t } = useLabels()
const dialog = useTemplateRef('dialog')
const jsonTextarea = useTemplateRef('jsonTextarea')

const sortOrderLabels = {
  default: 'defaultOrder',
  trafficUsed: 'sortTrafficUsed',
  trafficPercent: 'sortTrafficPercent',
  upload: 'sortUpload',
  download: 'sortDownload',
  expiry: 'sortExpiry'
}

const jsonText = ref('')
const jsonError = ref('')
const jsonDirty = ref(false)
let lastSyncedJson = ''

function clampCustomLineCount(value, fallback = 8) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(8, Math.max(1, Math.round(parsed)))
}

const lastCustomLineCount = ref(8)
watch(() => themeOptions.value?.three_net_panel_count, count => {
  if (Number.isInteger(count) && count >= 1 && count <= 8) lastCustomLineCount.value = count
}, { immediate: true })

const lineMode = computed(() => {
  const count = themeOptions.value?.three_net_panel_count
  if (count === 'default' || count === undefined || count === null || count === '') return 'default'
  if (count === 0) return '0'
  return 'custom'
})

const customLineCount = computed(() => {
  const count = themeOptions.value?.three_net_panel_count
  return Number.isInteger(count) && count >= 1 && count <= 8 ? count : lastCustomLineCount.value
})

function onLineModeChange(mode) {
  if (mode === 'default') {
    props.settings.update({ three_net_panel_count: 'default' })
    return
  }
  if (mode === '0') {
    props.settings.update({ three_net_panel_count: 0 })
    return
  }
  props.settings.update({ three_net_panel_count: lastCustomLineCount.value })
}

function onCustomLineInput(event) {
  const raw = String(event?.target?.value ?? '').trim()
  if (!raw) return
  const next = clampCustomLineCount(raw, lastCustomLineCount.value)
  lastCustomLineCount.value = next
  if (event?.target && Number(raw) !== next) event.target.value = String(next)
  props.settings.update({ three_net_panel_count: next })
}

function onCustomLineChange(event) {
  const raw = String(event?.target?.value ?? '').trim()
  const next = clampCustomLineCount(raw || lastCustomLineCount.value, lastCustomLineCount.value)
  lastCustomLineCount.value = next
  if (event?.target) event.target.value = String(next)
  props.settings.update({ three_net_panel_count: next })
}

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
    if (jsonTextarea.value) jsonTextarea.value.value = serialized
    jsonError.value = ''
    jsonDirty.value = false
  }
  lastSyncedJson = serialized
}

watch(themeOptions, syncFromOptions, { immediate: true, deep: true })

watch(() => props.open, open => {
  if (!open) return
  jsonError.value = ''
  if (!jsonDirty.value) syncFromOptions(themeOptions.value)
})

function parseJsonObject() {
  const rawText = jsonTextarea.value?.value ?? jsonText.value
  let parsed
  try {
    parsed = JSON.parse(rawText)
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
  jsonText.value = event?.target?.value ?? jsonText.value
  jsonDirty.value = true
  if (jsonError.value) jsonError.value = ''
}

function formatEditor() {
  const parsed = parseJsonObject()
  if (!parsed) return
  const formatted = JSON.stringify(parsed, null, 2)
  jsonText.value = formatted
  if (jsonTextarea.value) jsonTextarea.value.value = formatted
  jsonDirty.value = formatted !== lastSyncedJson
  jsonError.value = ''
}

function resetEditor() {
  jsonError.value = ''
  jsonDirty.value = false
  const saved = normalizeThemeOptions(sites[0]?.config?.theme_options)
  const savedJson = JSON.stringify(saved, null, 2)
  const currentText = jsonTextarea.value?.value ?? jsonText.value
  const currentOptionsJson = JSON.stringify(themeOptions.value ?? {}, null, 2)
  if (currentText !== savedJson || currentOptionsJson !== savedJson) {
    props.settings.reset?.()
    jsonText.value = savedJson
    lastSyncedJson = savedJson
  } else {
    jsonText.value = JSON.stringify(normalizeThemeOptions({}), null, 2)
  }
  if (jsonTextarea.value) jsonTextarea.value.value = jsonText.value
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
          <span>{{ t('sortBy') }}</span>
          <select class="aqua-button" :value="themeOptions.sort_order" @change="settings.update({ sort_order: $event.target.value })">
            <option v-for="order in SORT_ORDERS" :key="order" :value="order">{{ t(sortOrderLabels[order]) }}</option>
          </select>
        </label>
        <label>
          <span>{{ t('lineCount') }}</span>
          <div class="aqua-setting-line-control">
            <select class="aqua-button" :value="lineMode" @change="onLineModeChange($event.target.value)">
              <option value="default">{{ t('defaultLines') }}</option>
              <option value="0">{{ t('hideLines') }}</option>
              <option value="custom">{{ t('customLineCount') }}</option>
            </select>
            <input
              v-if="lineMode === 'custom'"
              type="number"
              min="1"
              max="8"
              step="1"
              class="aqua-button aqua-setting-number"
              :aria-label="t('customLineCount')"
              :value="customLineCount"
              @input="onCustomLineInput"
              @change="onCustomLineChange"
            >
          </div>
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
          ref="jsonTextarea"
          v-model="jsonText"
          class="aqua-json-editor"
          rows="6"
          spellcheck="false"
          :aria-invalid="Boolean(jsonError)"
          :aria-describedby="jsonError ? 'aqua-theme-json-error' : undefined"
          @input="onInput"
        ></textarea>
        <p v-if="jsonError" id="aqua-theme-json-error" class="aqua-setting-error" role="alert">{{ jsonError }}</p>
      </div>
    </div>
  </dialog>
</template>
