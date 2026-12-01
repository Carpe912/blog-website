<script setup lang="ts">
const props = defineProps<{
  label: string
  allLabel: string
  total: number
  options: { value: string; label: string; count: number }[]
  selected: string[]
}>()

const emit = defineEmits<{
  toggle: [value: string]
  clear: []
}>()

const filters = ref<HTMLElement | null>(null)
const expanded = ref(false)
const compactCount = ref<number | null>(null)
const hasMore = computed(() => compactCount.value !== null && compactCount.value < props.options.length)
const selectedValues = computed(() => new Set(props.selected))
const activeClass = 'font-medium text-[var(--reader-ink)] underline decoration-[var(--reader-accent)] underline-offset-4'
const inactiveClass = 'text-[var(--reader-muted)] hover:text-[var(--reader-ink)]'

function measureRows() {
  const element = filters.value
  if (!element) return

  // 收起时保留各项尺寸，以便视口变化后重新计算换行。
  const buttons = Array.from(element.children)
  const toggleWidth = buttons.pop()!.getBoundingClientRect().width
  const availableWidth = element.getBoundingClientRect().width
  const gap = Number.parseFloat(getComputedStyle(element).columnGap)
  const compactOptionWidth = Math.max(0, availableWidth - gap - toggleWidth)
  let row = 1
  let rowWidth = 0
  let lastCompactIndex = 0

  for (const [index, button] of buttons.entries()) {
    const fullWidth = button.getBoundingClientRect().width
    const width = index === 0 ? fullWidth : Math.min(fullWidth, compactOptionWidth)
    if (rowWidth && rowWidth + gap + width > availableWidth) {
      row += 1
      rowWidth = 0
    }
    if (row > 2) break

    rowWidth += rowWidth ? gap + width : width
    // 「全部」占第一项。给第二行末尾预留展开按钮的位置。
    if (row === 1 || rowWidth + gap + toggleWidth <= availableWidth) lastCompactIndex = index
  }

  compactCount.value = row > 2 ? lastCompactIndex : props.options.length
}

watch(filters, (element, _, onCleanup) => {
  if (!element) return
  measureRows()
  const observer = new ResizeObserver(measureRows)
  observer.observe(element)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

watch(() => [props.options, props.selected, props.total], measureRows, { flush: 'post' })
</script>

<template>
  <div class="archive-filters rounded-md border border-[var(--reader-line)] px-4 py-3">
    <div
      ref="filters"
      role="group"
      :aria-label="label"
      class="relative flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] leading-5"
      :class="compactCount === null && 'max-h-14 overflow-clip'"
    >
      <button
        type="button"
        class="max-w-full truncate py-0.5 transition-colors"
        :class="selected.length ? inactiveClass : activeClass"
        :aria-pressed="selected.length === 0"
        @click="emit('clear')"
      >
        {{ allLabel }}<span class="ml-1 text-[11px] tabular-nums opacity-60">{{ total }}</span>
      </button>
      <button
        v-for="(option, index) in options"
        :key="option.value"
        type="button"
        class="py-0.5 transition-colors"
        :class="[
          expanded ? 'max-w-full break-words' : 'max-w-[calc(100%_-_3rem)] truncate',
          selectedValues.has(option.value) ? activeClass : inactiveClass,
          !expanded && compactCount !== null && index >= compactCount && 'absolute left-0 top-0 invisible',
        ]"
        :aria-pressed="selectedValues.has(option.value)"
        :title="option.label"
        @click="emit('toggle', option.value)"
      >
        {{ option.label }}<span class="ml-1 text-[11px] tabular-nums opacity-60">{{ option.count }}</span>
      </button>
      <button
        type="button"
        class="w-8 shrink-0 whitespace-nowrap py-0.5 text-left text-[var(--reader-accent)] underline-offset-4 hover:underline"
        :class="!hasMore && 'absolute left-0 top-0 invisible'"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? '收起' : '展开' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.archive-filters {
  font-family: var(--reader-display);
}
</style>
