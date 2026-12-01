<script setup>
import { canRead, useMonitor } from '../composables/useMonitor.js'
import { adminUrl } from '../utils/config.js'
import { useLabels } from '../utils/i18n.js'

defineProps({
  site: Object,
  source: String
})
const { themeOptions } = useMonitor()
const { t } = useLabels()
</script>

<template>
  <p v-if="site?.config && !canRead(site)" class="aqua-state">
    {{ source ? source + ' · ' : '' }}{{ t('loginRequired') }}
    <a v-if="themeOptions.show_admin_link" :href="adminUrl(site.base)">{{ t('admin') }}</a>
  </p>
</template>
