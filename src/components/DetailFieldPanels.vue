<script setup>
import { computed, ref } from 'vue'
import { buildFieldSets, fieldValue } from '../utils/detailFields.js'
import { useLabels } from '../utils/i18n.js'
import { format, sampleMetrics, sampleTimestamp, timeLabel } from '../utils/metrics.js'
import FieldPanel from './FieldPanel.vue'

const props = defineProps({
  server: { type: Object, required: true },
  switches: { type: Object, required: true }
})

const { t, locale } = useLabels()
const fieldsOpen = ref(false)
const fieldSets = computed(() => buildFieldSets({ server: props.server, switches: props.switches, locale: locale.value, t }))
const formatField = (key, value) => fieldValue(key, value, { locale: locale.value, t })
</script>

<template>
  <details class="aqua-panel aqua-detail-fields" @toggle="fieldsOpen = $event.target.open">
    <summary :title="t('moreFields')">{{ t('moreFields') }}</summary>
    <div v-if="fieldsOpen" class="aqua-field-panels">
      <FieldPanel v-for="[name, rows] of fieldSets" :key="name" :title="t(name)" :rows="rows" />
      <section v-if="Array.isArray(server.latestReportUpdates) && server.latestReportUpdates.length" class="aqua-panel aqua-section aqua-wide">
        <h2 :title="t('reports')">{{ t('reports') }}</h2>
        <div v-for="(report, index) of server.latestReportUpdates" :key="index" class="aqua-report">
          <dl class="aqua-fields">
            <div><dt :title="t('id')">{{ t('id') }}</dt><dd :title="report.serverId">{{ report.serverId }}</dd></div>
            <div><dt :title="t('reportTs')">{{ t('reportTs') }}</dt><dd :title="timeLabel(report.reportTs)">{{ timeLabel(report.reportTs) }}</dd></div>
            <div><dt :title="t('reportAge')">{{ t('reportAge') }}</dt><dd :title="format(report.reportAgeMs, ' ms', locale)">{{ format(report.reportAgeMs, ' ms', locale) }}</dd></div>
          </dl>
          <div v-if="Array.isArray(report.samples) && report.samples.length" class="aqua-sample-grid">
            <div v-for="(sample, position) of report.samples" :key="position" class="aqua-sample aqua-panel">
              <h3 :title="timeLabel(sampleTimestamp(sample, sampleMetrics(sample), report.reportTs))">{{ timeLabel(sampleTimestamp(sample, sampleMetrics(sample), report.reportTs)) }}</h3>
              <dl class="aqua-fields">
                <div v-for="(value, key) in sampleMetrics(sample) ?? {}" :key="key">
                  <dt :title="t(key)">{{ t(key) }}</dt><dd :title="formatField(key, value)">{{ formatField(key, value) }}</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </section>
    </div>
  </details>
</template>
