<script setup lang="ts">
defineProps<{ html: string }>()

const PREVIEW_HEIGHT_REM = 9
const contentId = useId()
const content = ref<HTMLElement | null>(null)
const overflowing = ref(false)
const expanded = ref(false)

watch(content, (element, _, onCleanup) => {
  if (!element) return

  const measure = () => {
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize)
    overflowing.value = element.scrollHeight > PREVIEW_HEIGHT_REM * rootFontSize + 1
    if (!overflowing.value) expanded.value = false
  }

  const observer = new ResizeObserver(measure)
  observer.observe(element)
  measure()
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
</script>

<template>
  <div class="mt-2">
    <div
      :id="contentId"
      :class="{ 'annotation-preview': overflowing && !expanded }"
      :style="expanded ? undefined : { maxHeight: `${PREVIEW_HEIGHT_REM}rem`, overflow: 'clip' }"
      @focusin="overflowing && (expanded = true)"
    >
      <div ref="content" class="doc-body annotation-content" v-html="html" />
    </div>
    <div v-if="overflowing || $slots.actions" class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <button
        v-if="overflowing"
        type="button"
        class="annotation-disclosure"
        :aria-controls="contentId"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? '收起' : '查看全部' }}
      </button>
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.annotation-content {
  display: flow-root;
}

.annotation-preview {
  mask-image: linear-gradient(#000 calc(100% - 1.25rem), transparent);
}

.annotation-disclosure {
  @apply min-h-9 text-sm font-medium underline-offset-4 hover:underline;
  color: var(--reader-accent);
}
</style>
