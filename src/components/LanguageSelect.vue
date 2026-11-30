<script setup>
import { useLabels } from '../utils/i18n.js'
import { LANGUAGES } from '../utils/language.js'

const { locale, t, setLanguage } = useLabels()
</script>

<template>
  <select class="aqua-button aqua-language-select" :aria-label="t('language')" :value="locale"
    @change="setLanguage($event.target.value)">
    <option v-for="{ code, label } of LANGUAGES" :key="code" :value="code">{{ label }}</option>
  </select>
</template>
