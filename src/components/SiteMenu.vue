<script setup>
import { nextTick, ref, useTemplateRef, watch } from 'vue'
import { useLabels } from '../utils/i18n.js'

const props = defineProps({ adminHref: String })
const { t } = useLabels()
const open = ref(false)
const menu = useTemplateRef('menu')
const trigger = useTemplateRef('trigger')
const adminLink = useTemplateRef('adminLink')

function closeOutside(event) {
  if (!menu.value?.contains(event.target)) open.value = false
}

function closeWithKeyboard() {
  if (!open.value) return
  open.value = false
  trigger.value?.focus()
}

async function focusLink() {
  if (!props.adminHref) return
  open.value = true
  await nextTick()
  adminLink.value?.focus()
}

watch(() => props.adminHref, () => { open.value = false })
watch(open, (visible, _, onCleanup) => {
  if (!visible) return
  document.addEventListener('pointerdown', closeOutside)
  onCleanup(() => document.removeEventListener('pointerdown', closeOutside))
})
</script>

<template>
  <div ref="menu" class="aqua-site-menu" @keydown.esc="closeWithKeyboard"
    @focusout="!$event.currentTarget.contains($event.relatedTarget) && (open = false)">
    <component :is="adminHref ? 'button' : 'span'" ref="trigger"
      :class="adminHref ? 'aqua-button aqua-menu-trigger' : 'aqua-menu-icon'" :type="adminHref ? 'button' : undefined"
      :aria-label="adminHref ? t('siteMenu') : undefined" :title="adminHref ? t('siteMenu') : undefined"
      :aria-controls="adminHref ? 'aqua-site-links' : undefined" :aria-expanded="adminHref ? open : undefined"
      @click="adminHref && (open = !open)" @keydown.down.prevent="focusLink">
      <span class="aqua-rack" aria-hidden="true"><i></i><i></i><i></i></span>
    </component>
    <nav v-if="adminHref" v-show="open" id="aqua-site-links" class="aqua-panel aqua-menu-links" :aria-label="t('siteMenu')">
      <a ref="adminLink" :href="adminHref">{{ t('admin') }}</a>
    </nav>
  </div>
</template>
