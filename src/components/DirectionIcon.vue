<script setup>
import { computed } from 'vue'
import arrowUpActive from '../assets/arrow-up-active.png'
import arrowUpIdle from '../assets/arrow-up-idle.png'
import arrowDownActive from '../assets/arrow-down-active.png'
import arrowDownIdle from '../assets/arrow-down-idle.png'

const props = defineProps({
  direction: {
    type: String,
    required: true,
    validator: value => value === 'up' || value === 'down'
  },
  active: {
    type: Boolean,
    default: false
  }
})

const icons = {
  up: { active: arrowUpActive, idle: arrowUpIdle },
  down: { active: arrowDownActive, idle: arrowDownIdle }
}

const src = computed(() => icons[props.direction][props.active ? 'active' : 'idle'])
</script>

<template>
  <img :src="src" class="aqua-emoji-arrow aqua-direction-icon" :class="{ 'is-active': active }" alt="" aria-hidden="true" decoding="async">
</template>
