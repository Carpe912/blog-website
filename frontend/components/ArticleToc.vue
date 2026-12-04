<script setup lang="ts">
/**
 * ArticleToc — 文章目录侧栏
 *
 * 交互：
 *  - 拖拽右侧手柄调宽度（200~480），拖到 200 以下松手自动折叠
 *  - 折叠后可从左侧窄栏展开
 *  - 标题被截断时，鼠标移上去浮层显示完整文字
 *  - 宽度与折叠状态记在 localStorage，重进保持
 */
import { DEFAULT_TOC_WIDTH, type TocHeading } from '~/composables/useToc'

defineProps<{
  headings: TocHeading[]
  activeId: string
}>()

/** 通知父级当前占用的宽度（折叠时为 0），用于正文让位 */
const emit = defineEmits<{ 'update:width': [number] }>()

const MIN_WIDTH = 120 // 拖拽允许的最小值
const MAX_WIDTH = 480
const COLLAPSE_THRESHOLD = 200 // 松手时低于此宽度自动折叠
const WIDTH_KEY = 'blog-toc-width'
const COLLAPSED_KEY = 'blog-toc-collapsed'

const width = ref(DEFAULT_TOC_WIDTH)
const collapsed = ref(false)
const dragging = ref(false)
const mobileToc = ref<HTMLDetailsElement | null>(null)
const sidebar = ref<HTMLElement | null>(null)

const tip = reactive({ visible: false, text: '', top: 0, left: 0 })

function syncWidth() {
  emit('update:width', collapsed.value ? 0 : width.value)
}

onMounted(() => {
  const saved = Number(localStorage.getItem(WIDTH_KEY))
  if (Number.isFinite(saved) && saved >= COLLAPSE_THRESHOLD && saved <= MAX_WIDTH) {
    width.value = saved
  }
  collapsed.value = localStorage.getItem(COLLAPSED_KEY) === '1'
  syncWidth()
})

watch([width, collapsed], syncWidth)

/* ── 拖拽 ─────────────────────────────────────────────── */
let startX = 0
let startWidth = 0

function startDrag(e: PointerEvent) {
  dragging.value = true
  startX = e.clientX
  startWidth = sidebar.value?.getBoundingClientRect().width ?? width.value
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', endDrag)
  document.body.style.userSelect = 'none'
  document.body.style.cursor = 'col-resize'
}

function onDragMove(e: PointerEvent) {
  const next = startWidth + (e.clientX - startX)
  width.value = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, next)))
}

function endDrag() {
  dragging.value = false
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', endDrag)
  window.removeEventListener('pointercancel', endDrag)
  document.body.style.userSelect = ''
  document.body.style.cursor = ''

  if (width.value < COLLAPSE_THRESHOLD) {
    collapse()
    return
  }
  localStorage.setItem(WIDTH_KEY, String(width.value))
}

/* ── 折叠 / 展开 ──────────────────────────────────────── */
function collapse() {
  collapsed.value = true
  localStorage.setItem(COLLAPSED_KEY, '1')
  hideTip()
}

function expand() {
  if (width.value < COLLAPSE_THRESHOLD) width.value = DEFAULT_TOC_WIDTH
  collapsed.value = false
  localStorage.setItem(COLLAPSED_KEY, '0')
  syncWidth()
}

function resetWidth() {
  width.value = DEFAULT_TOC_WIDTH
  localStorage.setItem(WIDTH_KEY, String(DEFAULT_TOC_WIDTH))
}

/* ── 截断文字的完整提示 ───────────────────────────────── */
function showTip(e: Event, text: string) {
  const el = e.currentTarget as HTMLElement
  // 没有真正被截断就不打扰
  if (el.scrollWidth <= el.clientWidth + 1) {
    tip.visible = false
    return
  }
  const rect = el.getBoundingClientRect()
  tip.text = text
  tip.top = Math.round(rect.top + rect.height / 2)
  tip.left = Math.round(rect.right + 10)
  tip.visible = true
}

function hideTip() {
  tip.visible = false
}

onBeforeUnmount(() => {
  if (dragging.value) endDrag()
})
</script>

<template>
  <details
    ref="mobileToc"
    class="toc-text mt-5 rounded-md border border-[var(--reader-line)] xl:hidden"
  >
    <summary class="cursor-pointer px-4 py-3 text-[15px] font-medium text-[var(--reader-muted)]">目录</summary>
    <nav aria-label="文章目录" class="grid gap-1 border-t border-[var(--reader-line)] px-4 py-2">
      <a
        v-for="heading in headings"
        :key="heading.id"
        :href="`#${heading.id}`"
        :aria-current="activeId === heading.id ? 'location' : undefined"
        class="break-words py-2 text-[15px] hover:text-[var(--reader-accent)]"
        :class="[
          heading.level === 1 ? 'font-medium' : heading.level === 2 ? 'pl-3' : 'pl-6',
          activeId === heading.id ? 'text-[var(--reader-accent)]' : 'text-[var(--reader-muted)]',
        ]"
        @click="mobileToc?.removeAttribute('open')"
      >
        {{ heading.text }}
      </a>
    </nav>
  </details>

  <ClientOnly>
    <Teleport to="#article-toc-sidebar">
      <div ref="sidebar" class="toc-sidebar">
        <button
          v-if="collapsed"
          type="button"
          class="flex h-11 w-full items-center justify-center text-[var(--reader-muted)] hover:text-[var(--reader-accent)]"
          title="展开目录"
          aria-label="展开目录"
          @click="expand"
        >
          <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>

        <div v-else class="relative">
          <aside
            class="toc-text toc-scroll overflow-y-auto overscroll-contain px-4 py-3"
            @scroll="hideTip"
          >
            <div class="mb-3 flex items-center justify-between">
              <p class="text-[15px] font-semibold text-[var(--reader-ink)]">
                目录
              </p>
              <button
                type="button"
                class="-mr-2 flex h-6 w-6 items-center justify-center rounded text-[var(--reader-muted)]
                       transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-accent)]"
                title="收起目录"
                aria-label="收起目录"
                @click="collapse"
              >
                <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                  stroke-linecap="round" stroke-linejoin="round">
                  <path d="M11 17l-5-5 5-5M18 17l-5-5 5-5" />
                </svg>
              </button>
            </div>

            <nav aria-label="文章目录" @mouseleave="hideTip">
              <a
                v-for="h in headings"
                :key="h.id"
                :href="`#${h.id}`"
                :aria-current="activeId === h.id ? 'location' : undefined"
                class="block truncate border-l-2 py-[5px] pr-2 text-sm leading-relaxed transition-colors"
                :class="[
                  h.level === 1 ? 'pl-2 font-medium' : h.level === 2 ? 'pl-5' : 'pl-8',
                  activeId === h.id
                    ? 'border-[var(--reader-accent)] bg-[var(--reader-surface)] font-medium text-[var(--reader-accent)]'
                    : 'border-[var(--reader-line)] text-[var(--reader-muted)] hover:text-[var(--reader-accent)]',
                ]"
                @mouseenter="showTip($event, h.text)"
                @focus="showTip($event, h.text)"
                @blur="hideTip"
              >
                {{ h.text }}
              </a>
            </nav>
          </aside>

          <!-- 宽度拖拽手柄 -->
          <div
            class="absolute inset-y-0 -right-[3px] z-10 w-[6px] cursor-col-resize touch-none
                   transition-colors hover:bg-slate-300/60 dark:hover:bg-ink-600/60"
            :class="dragging ? 'bg-slate-300/80 dark:bg-ink-600/80' : ''"
            title="拖动调整宽度，双击恢复默认"
            @pointerdown.prevent="startDrag"
            @dblclick="resetWidth"
          />
        </div>
      </div>
    </Teleport>
  </ClientOnly>

  <!-- 被截断标题的完整文字 -->
  <div
    v-if="tip.visible"
    class="toc-text pointer-events-none fixed z-50 hidden max-w-[320px] rounded-md bg-slate-900/95 px-2.5 py-1.5
           text-[13px] leading-snug text-white shadow-lg dark:bg-ink-100 dark:text-ink-900 xl:block"
    :style="{ top: tip.top + 'px', left: tip.left + 'px', transform: 'translateY(-50%)' }"
  >
    {{ tip.text }}
  </div>
</template>

<style scoped>
.toc-sidebar {
  position: sticky;
  top: 0;
  z-index: 2;
}

.toc-scroll {
  height: 100dvh;
}

.toc-text {
  font-family: var(--reader-body-font);
}
</style>
