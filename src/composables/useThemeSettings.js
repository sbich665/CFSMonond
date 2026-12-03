import { ref } from 'vue'
import { isPlainObject, normalizeThemeOptions } from '../utils/config.js'
import { useMonitor } from './useMonitor.js'

export function useThemeSettings() {
  const { sites, themeOptions, overviewFilters } = useMonitor()
  const status = ref('')
  let draft
  let timer
  let saving = false
  let revision = 0
  let due = false

  function syncThemeOptions(value) {
    themeOptions.value = value
    overviewFilters.order = value.sort_order
  }

  async function save() {
    if (saving || !due || !draft) return
    const primary = sites[0]
    if (primary?.config?.authorization !== true) return
    saving = true
    due = false
    const current = revision
    const values = draft
    status.value = 'saving'
    try {
      const persisted = await primary.api.saveThemeOptions(values)
      primary.config.theme_options = persisted
      if (current === revision) {
        syncThemeOptions(normalizeThemeOptions(persisted))
        draft = null
        status.value = 'saved'
      }
    } catch {
      if (current === revision) {
        syncThemeOptions(normalizeThemeOptions(primary.config.theme_options))
        status.value = 'saveFailed'
      }
    } finally {
      saving = false
      if (due) void save()
    }
  }

  function update(patch) {
    if (sites[0]?.config?.authorization !== true) return
    draft = normalizeThemeOptions({ ...(draft ?? themeOptions.value), ...patch })
    syncThemeOptions(draft)
    revision += 1
    status.value = 'waiting'
    due = false
    clearTimeout(timer)
    timer = setTimeout(() => {
      due = true
      void save()
    }, 350)
  }

  async function replace(nextObject) {
    if (!isPlainObject(nextObject)) {
      throw new TypeError('Theme options must be a plain object')
    }
    if (sites[0]?.config?.authorization !== true) return false
    clearTimeout(timer)
    draft = normalizeThemeOptions(nextObject)
    syncThemeOptions(draft)
    revision += 1
    due = true
    await save()
    return status.value === 'saved'
  }

  function retry() {
    if (!draft || sites[0]?.config?.authorization !== true) return
    syncThemeOptions(draft)
    due = true
    void save()
  }

  function reset() {
    clearTimeout(timer)
    due = false
    draft = null
    revision += 1
    status.value = ''
    syncThemeOptions(normalizeThemeOptions(sites[0]?.config?.theme_options))
  }

  return { status, update, replace, retry, reset }
}
