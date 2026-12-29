<script setup lang="ts">
const props = defineProps<{
  options: { value: string; label: string; count: number }[]
  selected: string[]
}>()

const emit = defineEmits<{ toggle: [value: string]; clear: [] }>()
const keyword = ref('')
const matches = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  return props.options.filter(option => option.label.toLowerCase().includes(term))
})
</script>

<template>
  <div role="group" aria-label="标签筛选" class="mt-3 rounded-lg border border-[var(--reader-line)] p-3 text-sm">
    <div class="flex items-center gap-3">
      <input v-model="keyword" type="search" aria-label="查找标签" placeholder="查找标签"
        class="min-w-0 flex-1 rounded-md bg-[var(--reader-surface)] px-3 py-2">
      <button :aria-pressed="!selected.length" @click="emit('clear')">全部标签</button>
    </div>
    <div class="mt-2 flex max-h-48 flex-wrap gap-x-4 overflow-auto text-[var(--reader-muted)]">
      <button v-for="option in matches" :key="option.value" class="max-w-full break-words py-2"
        :aria-pressed="selected.includes(option.value)" @click="emit('toggle', option.value)">
        {{ option.label }} <small>{{ option.count }}</small>
      </button>
      <span v-if="!matches.length" role="status" class="py-2">没有匹配的标签</span>
    </div>
  </div>
</template>

<style scoped>
button:hover, button[aria-pressed=true] { color: var(--reader-accent); }
button[aria-pressed=true] { text-decoration: underline; text-underline-offset: 4px; }
</style>
