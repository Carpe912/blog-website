<script setup lang="ts">
import {
  captureAnnotation, locateAnnotations, type AnnotationAnchor, type ArticleAnnotation,
} from '~/utils/annotationAnchors'

const props = defineProps<{
  postId: number
  article: HTMLElement | null
  articleHtml: string
  returnPath: string
}>()
const emit = defineEmits<{ 'update:sidebar-open': [boolean] }>()

const token = useCookie<string | null>('admin_token')
const api = usePostAnnotationsApi(() => token.value)
const notes = ref<ArticleAnnotation[]>([])
const ranges = shallowRef(new Map<string, Range>())
const dialog = ref<HTMLDialogElement | null>(null)
const panelBody = ref<HTMLElement | null>(null)
const expandButton = ref<HTMLButtonElement | null>(null)
const collapseButton = ref<HTMLButtonElement | null>(null)
const actionButton = ref<HTMLButtonElement | null>(null)
const selection = shallowRef<{ range: Range; x: number; y: number } | null>(null)
const draft = shallowRef<{ anchor: AnnotationAnchor; id: string; revision?: number } | null>(null)
const draftRange = shallowRef<Range | null>(null)
const activeNoteId = ref<string | null>(null)
const markerPositions = shallowRef(new Map<string, number>())
const wide = ref(false)
const panelIntent = ref<'auto' | 'open' | 'closed'>('auto')
const panelOpen = computed(() => panelIntent.value === 'open'
  || (panelIntent.value === 'auto' && wide.value && notes.value.length > 0))
const sidebarOpen = computed(() => wide.value && panelOpen.value)
const content = ref('')
const loading = ref(false)
const busy = ref(false)
const loadError = ref(false)
const message = ref('')
const selectionMessage = ref('')
const highlightName = 'blog-annotations'
const activeHighlightName = 'blog-annotation-active'
let highlight: Highlight | undefined
let activeHighlight: Highlight | undefined
let frame = 0
let markerFrame = 0
let readVersion = 0

const loginLink = computed(() => ({ path: '/admin/login', query: { returnTo: props.returnPath } }))
const orderedNotes = computed(() => [...notes.value].sort((a, b) => {
  const first = ranges.value.get(a.id)
  const second = ranges.value.get(b.id)
  if (first && second) return first.compareBoundaryPoints(Range.START_TO_START, second)
  if (first) return -1
  if (second) return 1
  return a.start - b.start
}))
const draftNumber = computed(() => orderedNotes.value.findIndex(note => note.id === draft.value?.id) + 1)

watch(sidebarOpen, open => emit('update:sidebar-open', open))

watch([panelOpen, wide, dialog], ([open, isWide, element]) => {
  if (!element) return
  if (element.matches(':modal')) {
    if (open && !isWide) return
    element.close()
  }
  if (isWide) {
    element.toggleAttribute('open', open)
  } else {
    element.removeAttribute('open')
    if (open) element.showModal()
  }
}, { flush: 'post' })

function status(error: unknown) {
  return (error as { statusCode?: number } | null)?.statusCode
}

async function loadNotes() {
  const version = ++readVersion
  loadError.value = false
  if (!token.value) {
    notes.value = []
    loading.value = false
    return
  }
  loading.value = true
  try {
    const result = await api.list(props.postId)
    if (version === readVersion) notes.value = result
  } catch (error) {
    if (version !== readVersion) return
    if (status(error) === 401) token.value = null
    else loadError.value = true
  } finally {
    if (version === readVersion) loading.value = false
  }
}

watch([() => props.postId, token], () => {
  notes.value = []
  activeNoteId.value = null
  selection.value = null
  selectionMessage.value = ''
  panelIntent.value = 'auto'
  leaveEditor()
  void loadNotes()
}, { immediate: true })

function clearHighlights() {
  if (highlight && window.CSS?.highlights?.get(highlightName) === highlight) {
    window.CSS.highlights.delete(highlightName)
  }
  if (activeHighlight && window.CSS?.highlights?.get(activeHighlightName) === activeHighlight) {
    window.CSS.highlights.delete(activeHighlightName)
  }
  highlight = undefined
  activeHighlight = undefined
}

watch([() => props.article, () => props.articleHtml, notes], ([article]) => {
  ranges.value = article && notes.value.length ? locateAnnotations(article, notes.value) : new Map()
}, { flush: 'post' })

watch([ranges, activeNoteId, draftRange], () => {
  clearHighlights()
  if (!window.CSS?.highlights || typeof Highlight !== 'function') return
  if (ranges.value.size) {
    highlight = new Highlight(...ranges.value.values())
    window.CSS.highlights.set(highlightName, highlight)
  }
  const current = draftRange.value ?? ranges.value.get(activeNoteId.value ?? '')
  if (current) {
    activeHighlight = new Highlight(current)
    activeHighlight.priority = 1
    window.CSS.highlights.set(activeHighlightName, activeHighlight)
  }
}, { flush: 'post' })

function measureMarkers() {
  if (markerFrame) return
  markerFrame = requestAnimationFrame(() => {
    markerFrame = 0
    const positions = new Map<string, number>()
    const top = props.article?.getBoundingClientRect().top ?? 0
    let nextTop = 0
    for (const note of orderedNotes.value) {
      const rect = firstTextRect(ranges.value.get(note.id))
      if (!rect) continue
      const y = Math.max(nextTop, rect.top - top)
      positions.set(note.id, y)
      nextTop = y + 24
    }
    markerPositions.value = positions
  })
}

function firstTextRect(range?: Range) {
  return Array.from(range?.getClientRects() ?? []).find(rect => rect.width > 0 && rect.height > 0)
}

watch(ranges, measureMarkers, { flush: 'post' })

function selectionRange() {
  const current = window.getSelection()
  const article = props.article
  if (!article || !current?.rangeCount || current.isCollapsed) return
  const range = current.getRangeAt(0)
  if (article.contains(range.startContainer) && article.contains(range.endContainer) && current.toString().trim()) {
    return range
  }
}

function refreshSelection() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    if (draft.value || (panelOpen.value && !wide.value)) return
    const range = selectionRange()
    if (!range) {
      if (document.activeElement !== actionButton.value) {
        selection.value = null
        selectionMessage.value = ''
      }
      return
    }
    const rect = Array.from(range.getClientRects()).find(box => box.bottom > 0 && box.top < window.innerHeight)
    if (!rect) {
      selection.value = null
      return
    }
    selection.value = {
      range: range.cloneRange(),
      x: Math.min(window.innerWidth - 62, Math.max(62, (rect.left + rect.right) / 2)),
      y: rect.top >= 54 ? rect.top - 48 : rect.bottom + 6,
    }
  })
}

const sidebarMedia = window.matchMedia('(min-width: 48rem)')
function syncViewport() {
  wide.value = sidebarMedia.matches
}

onMounted(() => {
  syncViewport()
  sidebarMedia.addEventListener('change', syncViewport)
  document.addEventListener('selectionchange', refreshSelection)
  window.addEventListener('scroll', refreshSelection, { passive: true })
  window.addEventListener('resize', refreshSelection, { passive: true })
  document.fonts?.addEventListener('loadingdone', measureMarkers)
})

onUnmounted(() => {
  readVersion++
  cancelAnimationFrame(frame)
  cancelAnimationFrame(markerFrame)
  sidebarMedia.removeEventListener('change', syncViewport)
  document.removeEventListener('selectionchange', refreshSelection)
  window.removeEventListener('scroll', refreshSelection)
  window.removeEventListener('resize', refreshSelection)
  document.fonts?.removeEventListener('loadingdone', measureMarkers)
  clearHighlights()
})

function openPanel() {
  message.value = ''
  panelIntent.value = 'open'
}

function closePanel(restoreFocus = wide.value && dialog.value?.contains(document.activeElement)) {
  panelIntent.value = 'closed'
  leaveEditor()
  if (restoreFocus) {
    void nextTick(() => expandButton.value?.focus({ preventScroll: true }))
  }
}

function openList() {
  selection.value = null
  openPanel()
  if (token.value && !loading.value) void loadNotes()
}

async function expandSidebar() {
  openList()
  await nextTick()
  collapseButton.value?.focus({ preventScroll: true })
}

function annotationId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

async function startAnnotation() {
  if (busy.value || draft.value) return
  const range = selection.value?.range
  const anchor = range && props.article ? captureAnnotation(props.article, range) : null
  if (!anchor) return
  if (anchor.quote.length > 24_000) {
    selectionMessage.value = '选中的文字过长，请缩短后再添加批注。'
    return
  }
  if (token.value) {
    activeNoteId.value = null
    draftRange.value = range ?? null
    draft.value = { anchor, id: annotationId() }
  }
  content.value = ''
  openPanel()
  selection.value = null
  selectionMessage.value = ''
  window.getSelection()?.removeAllRanges()
  if (wide.value && range) {
    await nextTick()
    keepSourceVisible(range)
  }
}

function edit(note: ArticleAnnotation) {
  const { start, quote, prefix, suffix, id, revision } = note
  activeNoteId.value = id
  draft.value = { anchor: { start, quote, prefix, suffix }, id, revision }
  content.value = note.content
  message.value = ''
}

function leaveEditor() {
  draft.value = null
  draftRange.value = null
  content.value = ''
  message.value = ''
}

function writeError(error: unknown, fallback: string) {
  if (status(error) === 401) {
    token.value = null
    return
  }
  if (status(error) === 409) {
    message.value = '批注已在其他设备修改或删除。请返回列表重新打开。'
    void loadNotes()
    return
  }
  const details = (error as { data?: { message?: unknown } } | null)?.data?.message
  message.value = status(error) === 400 && typeof details === 'string' ? details : fallback
}

async function save() {
  const current = draft.value
  if (!current || busy.value || !token.value) return
  if (!content.value || content.value === '<p></p>') {
    message.value = '请输入批注内容。'
    return
  }
  busy.value = true
  message.value = ''
  const postId = props.postId
  try {
    const note = current.revision
      ? await api.update(postId, current.id, content.value, current.revision)
      : await api.create(postId, { ...current.anchor, id: current.id, content: content.value })
    if (props.postId !== postId || !token.value) return
    readVersion++
    loading.value = false
    notes.value = notes.value.some(item => item.id === note.id)
      ? notes.value.map(item => item.id === note.id ? note : item)
      : [...notes.value, note]
    leaveEditor()
    activeNoteId.value = note.id
    message.value = '批注已保存。'
    await nextTick()
    revealCard(note.id)
  } catch (error) {
    if (props.postId === postId) writeError(error, '批注暂时无法保存，请重试。')
  } finally {
    busy.value = false
  }
}

async function remove(note: ArticleAnnotation) {
  if (busy.value || !window.confirm('删除这条批注？')) return
  busy.value = true
  message.value = ''
  const postId = props.postId
  try {
    await api.remove(postId, note.id, note.revision)
    if (props.postId !== postId || !token.value) return
    readVersion++
    loading.value = false
    notes.value = notes.value.filter(item => item.id !== note.id)
    if (activeNoteId.value === note.id) activeNoteId.value = null
    message.value = '批注已删除。'
  } catch (error) {
    if (props.postId === postId) writeError(error, '批注暂时无法删除，请重试。')
  } finally {
    busy.value = false
  }
}

function scrollToSource(range: Range, behavior: ScrollBehavior) {
  const rect = firstTextRect(range)
  if (!rect) return
  window.scrollTo({
    top: window.scrollY + rect.top - Math.min(120, window.innerHeight / 4),
    behavior,
  })
}

function keepSourceVisible(range: Range) {
  const rect = firstTextRect(range)
  if (rect && (rect.top < 24 || rect.bottom > window.innerHeight - 24)) {
    scrollToSource(range, 'instant')
  }
}

async function jumpTo(note: ArticleAnnotation) {
  const range = ranges.value.get(note.id)
  if (!range) return
  activeNoteId.value = note.id
  if (!wide.value) closePanel()
  await nextTick()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  scrollToSource(range, reducedMotion ? 'instant' : 'smooth')
}

function revealCard(id: string) {
  const card = document.getElementById(`article-note-${id}`)
  const body = panelBody.value
  if (!card || !body) return
  card.focus({ preventScroll: true })
  const bounds = body.getBoundingClientRect()
  const rect = card.getBoundingClientRect()
  if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
    body.scrollTop += rect.top - bounds.top - 12
  }
}

async function openNote(note: ArticleAnnotation) {
  if (draft.value || busy.value) return
  const openingSidebar = wide.value && !panelOpen.value
  activeNoteId.value = note.id
  openPanel()
  await nextTick()
  const range = ranges.value.get(note.id)
  if (openingSidebar && range) keepSourceVisible(range)
  revealCard(note.id)
}

function openFromHighlight(event: MouseEvent) {
  if (event.detail === 0 || selectionRange()
    || (event.target instanceof Element && event.target.closest('a, button, input'))) return
  const note = orderedNotes.value.find((item) => Array.from(ranges.value.get(item.id)?.getClientRects() ?? []).some(rect =>
    event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
  ))
  if (note) void openNote(note)
}

watch(() => props.article, (article, _, onCleanup) => {
  if (!article) return
  const resizeObserver = new ResizeObserver(measureMarkers)
  resizeObserver.observe(article)
  article.addEventListener('click', openFromHighlight)
  article.addEventListener('load', measureMarkers, true)
  onCleanup(() => {
    resizeObserver.disconnect()
    article.removeEventListener('click', openFromHighlight)
    article.removeEventListener('load', measureMarkers, true)
  })
}, { immediate: true })
</script>

<template>
  <button
    v-if="!wide"
    type="button"
    class="annotation-action annotation-mobile-trigger md:hidden"
    aria-controls="article-annotations-panel"
    :aria-expanded="panelOpen"
    aria-label="我的批注"
    title="我的批注"
    :disabled="busy"
    @click="openList"
  >
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M4 4h16v12h-7l-5 4v-4H4V4Z M8 8h8m-8 4h5" />
    </svg>
  </button>

  <div
    v-if="selection"
    class="annotation-selection"
    :style="{ left: selection.x + 'px', top: selection.y + 'px' }"
  >
    <button ref="actionButton" type="button" @pointerdown.prevent @click="startAnnotation">添加批注</button>
    <p v-if="selectionMessage" role="alert">{{ selectionMessage }}</p>
  </div>

  <Teleport v-if="markerPositions.size" to="#article-annotation-markers">
    <template v-for="(note, index) in orderedNotes" :key="note.id">
      <button
        v-if="markerPositions.has(note.id)"
        type="button"
        class="annotation-number annotation-marker"
        :style="{ top: `${markerPositions.get(note.id)}px` }"
        :aria-label="`查看批注 ${index + 1}`"
        :aria-current="activeNoteId === note.id ? 'true' : undefined"
        :disabled="busy || !!draft"
        @click="openNote(note)"
      >
        {{ index + 1 }}
      </button>
    </template>
  </Teleport>

  <Teleport to="#article-annotation-sidebar" :disabled="!wide">
    <button
      v-if="wide && !sidebarOpen"
      ref="expandButton"
      type="button"
      class="flex h-11 w-full items-center justify-center text-[var(--reader-muted)] hover:text-[var(--reader-accent)]"
      aria-controls="article-annotations-panel"
      aria-expanded="false"
      aria-label="展开批注"
      title="展开批注"
      @click="expandSidebar"
    >
      <svg aria-hidden="true" class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round">
        <path d="m15 5-7 7 7 7" />
      </svg>
    </button>
    <dialog
      id="article-annotations-panel"
      ref="dialog"
      class="annotation-dialog"
      :class="{ 'annotation-sidebar': wide }"
      aria-labelledby="article-annotations-title"
      @cancel.prevent="!busy && closePanel()"
    >
      <header class="flex items-start justify-between gap-3 border-b border-[var(--reader-line)] bg-[var(--reader-surface)] p-3">
        <div>
          <h2 id="article-annotations-title" class="reader-display text-xl font-bold">
            {{ draft ? (draft.revision ? '编辑批注' : '添加批注') : '我的批注' }}
          </h2>
          <p class="mt-1 text-sm text-[var(--reader-muted)]">批注保存在服务器，仅站长登录后可见。</p>
        </div>
        <button
          v-if="wide"
          ref="collapseButton"
          type="button"
          class="grid size-6 shrink-0 place-items-center rounded text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-paper)] hover:text-[var(--reader-accent)] disabled:opacity-50"
          aria-controls="article-annotations-panel"
          aria-expanded="true"
          aria-label="收起批注"
          title="收起批注"
          :disabled="busy"
          @click="closePanel(true)"
        >
          <svg aria-hidden="true" class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round">
            <path d="m6 7 5 5-5 5m7-10 5 5-5 5" />
          </svg>
        </button>
        <button v-else class="annotation-close" type="button" aria-label="关闭批注" autofocus :disabled="busy" @click="closePanel()">
          ×
        </button>
      </header>

      <div ref="panelBody" class="min-h-0 overflow-y-auto overscroll-contain p-3">
        <p v-if="message" role="status" class="mb-3 text-sm">{{ message }}</p>
        <div v-if="!token" class="space-y-3">
          <p class="text-sm">登录后台后即可保存和查看批注。</p>
          <NuxtLink :to="loginLink" class="annotation-primary">登录后台</NuxtLink>
        </div>
        <template v-else-if="draft">
          <div class="mb-3 flex items-start gap-2.5">
            <span v-if="draftNumber" class="annotation-number" :aria-label="`批注 ${draftNumber}`">{{ draftNumber }}</span>
            <blockquote class="annotation-quote min-w-0">{{ draft.anchor.quote }}</blockquote>
          </div>
          <div class="overflow-hidden rounded-md border border-[var(--reader-line)]">
            <LazyRichTextEditor v-model="content" compact placeholder="写下你的批注…" />
          </div>
          <div class="mt-4 flex justify-end gap-2">
            <button type="button" class="annotation-trigger" :disabled="busy" @click="leaveEditor">取消</button>
            <button type="button" class="annotation-primary" :disabled="busy" @click="save">
              {{ busy ? '保存中…' : '保存批注' }}
            </button>
          </div>
        </template>
        <p v-else-if="loading" role="status" class="text-sm">正在读取批注…</p>
        <div v-else-if="loadError" class="flex flex-wrap items-center gap-3">
          <p role="status" class="text-sm">暂时无法读取批注。</p>
          <button type="button" class="annotation-trigger" @click="loadNotes">重试</button>
        </div>
        <p v-else-if="!notes.length" class="text-sm">选中正文中的文字，再点击「添加批注」。</p>
        <ul v-else class="space-y-3">
          <li
            v-for="(note, index) in orderedNotes"
            :id="'article-note-' + note.id"
            :key="note.id"
            tabindex="-1"
            class="annotation-card min-w-0 rounded-lg border border-[var(--reader-line)] bg-[var(--reader-paper)] p-3"
            :data-active="activeNoteId === note.id ? '' : undefined"
          >
            <div class="flex items-start gap-2">
              <span class="annotation-number" :aria-label="`批注 ${index + 1}`">{{ index + 1 }}</span>
              <button
                v-if="ranges.has(note.id)"
                type="button"
                class="annotation-title text-[var(--reader-accent)] hover:underline focus-visible:underline"
                title="定位到原文"
                @click="jumpTo(note)"
              >
                {{ note.quote }}
              </button>
              <blockquote v-else class="annotation-title text-[var(--reader-muted)]">{{ note.quote }}</blockquote>
            </div>
            <ArticleAnnotationContent :html="note.content">
              <template #actions>
                <div class="ml-auto flex flex-wrap items-center justify-end gap-1">
                  <button
                    v-if="ranges.has(note.id)"
                    type="button"
                    class="annotation-action annotation-action-locate"
                    aria-label="定位到原文"
                    title="定位到原文"
                    @click="jumpTo(note)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <circle cx="12" cy="12" r="7" />
                      <path d="M12 2v5m0 10v5M2 12h5m10 0h5" />
                      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
                    </svg>
                  </button>
                  <span v-else class="mr-1 text-xs text-[var(--reader-muted)]">原文位置已变更</span>
                  <button
                    type="button"
                    class="annotation-action"
                    aria-label="编辑"
                    title="编辑"
                    :disabled="busy"
                    @click="edit(note)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="m14.5 5.5 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="annotation-action annotation-action-delete"
                    aria-label="删除"
                    title="删除"
                    :disabled="busy"
                    @click="remove(note)"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M4 7h16m-5 0V4H9v3m-3 0 1 13h10l1-13m-8 4v5m4-5v5" />
                    </svg>
                  </button>
                </div>
              </template>
            </ArticleAnnotationContent>
          </li>
        </ul>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.annotation-trigger,
.annotation-primary {
  @apply inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 text-sm;
}

.annotation-trigger {
  border: 1px solid var(--reader-line);
  color: var(--reader-muted);
}

.annotation-trigger:hover {
  color: var(--reader-accent);
}

.annotation-primary,
.annotation-selection button {
  background: var(--reader-accent);
  color: var(--reader-paper);
}

.annotation-primary:disabled,
.annotation-trigger:disabled,
.annotation-action:disabled,
.annotation-close:disabled {
  opacity: 0.55;
}

.annotation-close {
  @apply grid size-10 shrink-0 place-items-center rounded-md text-2xl leading-none;
  border: 1px solid var(--reader-line);
}

.annotation-close:hover:not(:disabled) {
  border-color: var(--reader-accent);
  color: var(--reader-accent);
}

.annotation-card[data-active] {
  border-color: color-mix(in srgb, var(--reader-accent) 58%, var(--reader-line));
}

.annotation-action {
  @apply grid size-7 shrink-0 place-items-center rounded-md transition-colors disabled:cursor-not-allowed;
  color: var(--reader-muted);
}

.annotation-action.annotation-mobile-trigger { @apply size-9; }

.annotation-action svg {
  @apply size-4;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.annotation-action-locate {
  color: var(--reader-accent);
}

.annotation-action-delete {
  @apply text-red-700 dark:text-red-300;
}

.annotation-action:hover:not(:disabled) {
  background: color-mix(in srgb, currentColor 13%, var(--reader-paper));
}

.annotation-selection {
  @apply fixed z-40 -translate-x-1/2 text-center;
}

.annotation-selection button {
  @apply min-h-10 whitespace-nowrap rounded-md px-3.5 text-sm font-medium shadow-lg;
}

.annotation-selection p {
  @apply mt-1 max-w-60 rounded-md px-2 py-1 text-sm shadow;
  background: var(--reader-paper);
  color: var(--reader-ink);
}

@media (pointer: coarse) {
  .annotation-selection {
    inset: auto auto calc(1rem + env(safe-area-inset-bottom)) 50% !important;
  }
  .annotation-selection button { min-height: 44px; }
  .annotation-action { @apply size-9; }
}

.annotation-dialog {
  width: min(46rem, calc(100% - 1.5rem));
  max-height: min(52rem, calc(100dvh - 1.5rem));
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--reader-line);
  border-radius: 0.75rem;
  background: var(--reader-paper);
  color: var(--reader-ink);
  @apply shadow-2xl open:flex open:flex-col;
}

.annotation-dialog > header { flex-shrink: 0; }
.annotation-dialog::backdrop { background: rgb(27 21 16 / 61%); }

.annotation-sidebar {
  position: static;
  width: 100%;
  max-width: none;
  max-height: 100dvh;
  margin: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.annotation-number {
  display: inline-grid;
  flex: none;
  min-width: 1.25rem;
  height: 1.25rem;
  place-items: center;
  border: 1px solid var(--reader-line);
  border-radius: 0.375rem;
  background: var(--reader-paper);
  color: var(--reader-accent);
  font: 600 0.6875rem/1 Inter, sans-serif;
  font-variant-numeric: tabular-nums;
}

.annotation-marker {
  position: absolute;
  right: -1.25rem;
  width: 1.25rem;
  pointer-events: auto;
}

.annotation-marker:hover:not(:disabled),
.annotation-marker[aria-current],
.annotation-card[data-active] .annotation-number {
  border-color: var(--reader-accent);
  background: var(--reader-accent);
  color: var(--reader-paper);
}

.annotation-title {
  @apply line-clamp-3 min-w-0 break-words text-left text-sm;
}

.annotation-sidebar :deep(.annotation-content) {
  font-size: 0.9375rem;
  overflow-wrap: anywhere;
}

.annotation-quote {
  @apply line-clamp-3 break-words border-l-2 pl-3 text-sm;
  border-color: var(--reader-accent);
  color: var(--reader-muted);
}

:global(::highlight(blog-annotations)) { background-color: rgb(205 153 55 / 36%); }
:global(::highlight(blog-annotation-active)) {
  background-color: rgb(213 143 45 / 55%);
  text-decoration: underline;
}
</style>
