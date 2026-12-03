<script setup>
import { computed } from 'vue'
import { useLabels } from '../utils/i18n.js'
import ProbeSparkline from './ProbeSparkline.vue'

const props = defineProps({ rows: { type: Array, required: true } })
const { t } = useLabels()

function columnReadings(rows, value, timeout) {
  return rows.filter(row => row?.[value] && !row[timeout]).map(row => row[value]).join('\n')
}

const showSparklines = computed(() => props.rows.length > 0 && props.rows.length <= 3)

const columns = computed(() => {
  const rows = props.rows
  const sparklines = showSparklines.value
  let lanes = [rows]
  if (rows.length > 3) {
    const middle = Math.ceil(rows.length / 2)
    const right = rows.slice(middle)
    if (right.length < middle) right.push(null)
    lanes = [rows.slice(0, middle), right]
  }
  return lanes.map(lane => {
    const delayTrend = sparklines && lane.some(row => row?.trend?.delay?.points?.length)
    const lossTrend = sparklines && lane.some(row => row?.trend?.loss?.points?.length)
    const lossAveraged = lane.some(row => row?.lossAveraged)
    return {
      rows: lane,
      delayTrend,
      lossTrend,
      trend: delayTrend || lossTrend,
      lossAverages: lossAveraged && lane.every(row => !row?.lossRate || row.lossAveraged || row.lossTimeout),
      delayReadings: delayTrend ? columnReadings(lane, 'delay', 'delayTimeout') : undefined,
      lossReadings: lossTrend ? columnReadings(lane, 'lossRate', 'lossTimeout') : undefined
    }
  })
})
</script>

<template>
  <div v-if="rows.length" class="aqua-card-probes" :class="{ 'aqua-path-paired': columns.length > 1 }">
    <table v-for="(column, index) of columns" :key="index" class="aqua-path-table"
      :class="{ 'aqua-path-trends': column.trend }"
    >
      <thead>
        <tr>
          <th scope="col"><span class="aqua-path-reading" :title="t('line')">{{ t('line') }}</span></th>
          <th scope="col" class="aqua-path-delay">
            <span class="aqua-path-reading" :title="t('latestDelay')">{{ t('delay') }}</span>
          </th>
          <th scope="col"><span class="aqua-path-reading" :title="t(column.lossAverages ? 'avgLoss' : 'loss')">{{ t(column.lossAverages ? 'avgLossShort' : 'loss') }}</span></th>
        </tr>
      </thead>
      <tbody>
        <template v-for="row of column.rows" :key="row?.id ?? 'spacer'">
          <tr v-if="row" :data-probe="row.id">
            <th scope="row"><span class="aqua-path-reading" :title="row.name">{{ row.name }}</span></th>
            <td class="aqua-path-delay" :class="{ 'aqua-timeout': row.delayTimeout }">
              <div class="aqua-path-value" :data-column-readings="column.delayTrend && (row.trend?.delay?.points?.length || (row.delay && !row.delayTimeout)) ? column.delayReadings : undefined">
                <ProbeSparkline v-if="showSparklines && row.trend?.delay?.points?.length" kind="delay" :name="row.name" :trend="row.trend" />
                <span class="aqua-path-reading" :title="row.delay && t('latestDelay') + ' · ' + row.delay">{{ row.delay }}</span>
              </div>
            </td>
            <td :class="{ 'aqua-timeout': row.lossTimeout }">
              <div class="aqua-path-value" :data-column-readings="column.lossTrend && (row.trend?.loss?.points?.length || (row.lossRate && !row.lossTimeout)) ? column.lossReadings : undefined">
                <ProbeSparkline v-if="showSparklines && row.trend?.loss?.points?.length" kind="loss" :name="row.name" :trend="row.trend" />
                <span class="aqua-path-reading" :title="row.lossRate && t(row.lossAveraged ? 'avgLoss' : 'last_updated') + ' · ' + row.lossRate">{{ row.lossRate }}</span>
              </div>
            </td>
          </tr>
          <tr v-else aria-hidden="true"><td></td><td></td><td></td></tr>
        </template>
      </tbody>
    </table>
  </div>
</template>
