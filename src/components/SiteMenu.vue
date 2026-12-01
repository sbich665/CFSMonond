<script setup>
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useLabels } from '../utils/i18n.js'

const props = defineProps({ adminHref: String, canSettings: Boolean })
const emit = defineEmits(['open-settings'])
const { t } = useLabels()
const open = ref(false)
const menu = useTemplateRef('menu')
const trigger = useTemplateRef('trigger')
const settingsButton = useTemplateRef('settingsButton')
const adminLink = useTemplateRef('adminLink')
const hasMenu = computed(() => Boolean(props.adminHref || props.canSettings))

function menuItems() {
  return [settingsButton.value, adminLink.value].filter(Boolean)
}

function closeOutside(event) {
  if (!menu.value?.contains(event.target)) open.value = false
}

function closeWithKeyboard() {
  if (!open.value) return
  open.value = false
  trigger.value?.focus()
}

async function focusFirstItem() {
  if (!hasMenu.value) return
  open.value = true
  await nextTick()
  menuItems()[0]?.focus()
}

function moveFocus(step) {
  const items = menuItems()
  if (!items.length) return
  const index = items.indexOf(document.activeElement)
  const next = index === -1 ? 0 : (index + step + items.length) % items.length
  items[next]?.focus()
}

function openSettings() {
  open.value = false
  emit('open-settings')
}

watch([() => props.adminHref, () => props.canSettings], () => { open.value = false })
watch(open, (visible, _, onCleanup) => {
  if (!visible) return
  document.addEventListener('pointerdown', closeOutside)
  onCleanup(() => document.removeEventListener('pointerdown', closeOutside))
})
</script>

<template>
  <div ref="menu" class="aqua-site-menu" @keydown.esc="closeWithKeyboard"
    @focusout="!$event.currentTarget.contains($event.relatedTarget) && (open = false)">
    <component :is="hasMenu ? 'button' : 'span'" ref="trigger"
      :class="hasMenu ? 'aqua-button aqua-menu-trigger' : 'aqua-menu-icon'" :type="hasMenu ? 'button' : undefined"
      :aria-label="hasMenu ? t('siteMenu') : undefined" :title="hasMenu ? t('siteMenu') : undefined"
      :aria-controls="hasMenu ? 'aqua-site-links' : undefined" :aria-expanded="hasMenu ? open : undefined"
      @click="hasMenu && (open = !open)" @keydown.down.prevent="focusFirstItem">
      <span class="aqua-rack" aria-hidden="true"><i></i><i></i><i></i></span>
    </component>
    <nav v-if="hasMenu" v-show="open" id="aqua-site-links" class="aqua-panel aqua-menu-links" :aria-label="t('siteMenu')"
      @keydown.down.prevent="moveFocus(1)" @keydown.up.prevent="moveFocus(-1)">
      <button v-if="canSettings" ref="settingsButton" type="button" class="aqua-menu-item" @click="openSettings">{{ t('settings') }}</button>
      <a v-if="adminHref" ref="adminLink" class="aqua-menu-item" :href="adminHref">{{ t('admin') }}</a>
    </nav>
  </div>
</template>
