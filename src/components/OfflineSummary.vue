<script setup>
import { computed, inject } from 'vue'
import { ReportClockKey } from '../composables/usePageActivity.js'
import { useLabels } from '../utils/i18n.js'
import { formatDuration, timeLabel } from '../utils/metrics.js'

const props = defineProps({
  lastSeen: { type: Number, default: null },
  fallbackNow: { type: Number, required: true }
})

const clock = inject(ReportClockKey, () => computed(() => props.fallbackNow), true)
const { t } = useLabels()
const lastSeenLabel = computed(() => props.lastSeen !== null ? timeLabel(props.lastSeen) : t('notReported'))
const lastSeenIso = computed(() => props.lastSeen !== null ? new Date(props.lastSeen).toISOString() : undefined)
const durationLabel = computed(() =>
  props.lastSeen !== null ? formatDuration(Math.max(0, clock.value - props.lastSeen), t) : t('notReported')
)
</script>

<template>
  <div class="aqua-card-probes aqua-card-offline">
    <dl class="aqua-offline-list">
      <div>
        <dt class="aqua-truncate">{{ t('lastSeen') }}</dt>
        <dd class="aqua-truncate" :title="lastSeenLabel">
          <time v-if="lastSeen !== null" :datetime="lastSeenIso">{{ lastSeenLabel }}</time>
          <template v-else>{{ t('notReported') }}</template>
        </dd>
      </div>
      <div>
        <dt class="aqua-truncate">{{ t('offlineDuration') }}</dt>
        <dd class="aqua-truncate" :title="durationLabel">{{ durationLabel }}</dd>
      </div>
    </dl>
  </div>
</template>
