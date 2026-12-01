<script setup>
import { computed } from 'vue'
import { useMonitor } from '../composables/useMonitor.js'
import { useLabels } from '../utils/i18n.js'
import { LANGUAGES } from '../utils/language.js'

const { languagePreference } = useMonitor()
const { locale, t, setLanguage } = useLabels()
const selected = computed(() => languagePreference?.value || 'auto')
const activeLabel = computed(() => LANGUAGES.find(item => item.code === locale.value)?.label || locale.value)
const autoLabel = computed(() => `Auto (${activeLabel.value})`)
</script>

<template>
  <select class="aqua-button aqua-language-select" :aria-label="t('language')" :value="selected"
    @change="setLanguage($event.target.value)">
    <option value="auto">{{ autoLabel }}</option>
    <option v-for="{ code, label } of LANGUAGES" :key="code" :value="code">{{ label }}</option>
  </select>
</template>
