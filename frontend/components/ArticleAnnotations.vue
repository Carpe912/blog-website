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

const token = useCookie<string | null>('admin_token')
const api = usePostAnnotationsApi(() => token.value)
const notes = ref<ArticleAnnotation[]>([])
const ranges = shallowRef(new Map<string, Range>())
const dialog = ref<HTMLDialogElement | null>(null)
const actionButton = ref<HTMLButtonElement | null>(null)
const selection = shallowRef<{ range: Range; x: number; y: number } | null>(null)
const draft = shallowRef<{ anchor: AnnotationAnchor; id: string; revision?: number } | null>(null)
const content = ref('')
const loading = ref(false)
const busy = ref(false)
const loadError = ref(false)
const message = ref('')
const selectionMessage = ref('')
const highlightName = 'blog-annotations'
let highlight: Highlight | undefined
let frame = 0
let readVersion = 0

const loginLink = computed(() => ({ path: '/admin/login', query: { returnTo: props.returnPath } }))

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
  selection.value = null
  selectionMessage.value = ''
  dialog.value?.close()
  void loadNotes()
}, { immediate: true })

function clearHighlight() {
  if (highlight && window.CSS?.highlights?.get(highlightName) === highlight) {
    window.CSS.highlights.delete(highlightName)
  }
  highlight = undefined
}

watch([() => props.article, () => props.articleHtml, notes], ([article]) => {
  clearHighlight()
  ranges.value = article && notes.value.length ? locateAnnotations(article, notes.value) : new Map()
  if (ranges.value.size && window.CSS?.highlights && typeof Highlight === 'function') {
    highlight = new Highlight(...ranges.value.values())
    window.CSS.highlights.set(highlightName, highlight)
  }
}, { flush: 'post' })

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
    if (dialog.value?.open) return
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

onMounted(() => {
  document.addEventListener('selectionchange', refreshSelection)
  window.addEventListener('scroll', refreshSelection, { passive: true })
  window.addEventListener('resize', refreshSelection, { passive: true })
})

onUnmounted(() => {
  readVersion++
  cancelAnimationFrame(frame)
  document.removeEventListener('selectionchange', refreshSelection)
  window.removeEventListener('scroll', refreshSelection)
  window.removeEventListener('resize', refreshSelection)
  clearHighlight()
})

function openDialog() {
  message.value = ''
  if (!dialog.value?.open) dialog.value?.showModal()
}

function openList() {
  draft.value = null
  content.value = ''
  openDialog()
  if (token.value && !loading.value) void loadNotes()
}

function annotationId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function startAnnotation() {
  const range = selection.value?.range
  const anchor = range && props.article ? captureAnnotation(props.article, range) : null
  if (!anchor) return
  if (anchor.quote.length > 24_000) {
    selectionMessage.value = '选中的文字过长，请缩短后再添加批注。'
    return
  }
  draft.value = { anchor, id: annotationId() }
  content.value = ''
  openDialog()
  selection.value = null
  selectionMessage.value = ''
  window.getSelection()?.removeAllRanges()
}

function edit(note: ArticleAnnotation) {
  const { start, quote, prefix, suffix, id, revision } = note
  draft.value = { anchor: { start, quote, prefix, suffix }, id, revision }
  content.value = note.content
  message.value = ''
}

function leaveEditor() {
  draft.value = null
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
    message.value = '批注已保存。'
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
    message.value = '批注已删除。'
  } catch (error) {
    if (props.postId === postId) writeError(error, '批注暂时无法删除，请重试。')
  } finally {
    busy.value = false
  }
}

function jumpTo(note: ArticleAnnotation) {
  const range = ranges.value.get(note.id)
  if (!range) return
  dialog.value?.close()
  requestAnimationFrame(() => {
    const rect = range.getClientRects()[0]
    if (!rect) return
    window.scrollTo({
      top: window.scrollY + rect.top - Math.min(120, window.innerHeight / 4),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  })
}

function openFromHighlight(event: MouseEvent) {
  if (event.detail === 0 || selectionRange()
    || (event.target instanceof Element && event.target.closest('a, button, input'))) return
  const note = notes.value.find((item) => Array.from(ranges.value.get(item.id)?.getClientRects() ?? []).some(rect =>
    event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
  ))
  if (!note) return
  draft.value = null
  openDialog()
  const entry = document.getElementById('article-note-' + note.id)
  entry?.focus({ preventScroll: true })
  entry?.scrollIntoView({ block: 'nearest' })
}

watch(() => props.article, (article, _, onCleanup) => {
  if (!article) return
  article.addEventListener('click', openFromHighlight)
  onCleanup(() => article.removeEventListener('click', openFromHighlight))
}, { immediate: true })
</script>

<template>
  <button type="button" class="annotation-trigger" @click="openList">
    我的批注<span v-if="notes.length" class="tabular-nums">{{ notes.length }}</span>
  </button>

  <div
    v-if="selection"
    class="annotation-selection"
    :style="{ left: selection.x + 'px', top: selection.y + 'px' }"
  >
    <button ref="actionButton" type="button" @pointerdown.prevent @click="startAnnotation">添加批注</button>
    <p v-if="selectionMessage" role="alert">{{ selectionMessage }}</p>
  </div>

  <dialog
    ref="dialog"
    class="annotation-dialog"
    aria-labelledby="article-annotations-title"
    @close="leaveEditor"
    @cancel.prevent="!busy && dialog?.close()"
  >
    <header class="flex items-start justify-between gap-4 border-b border-[var(--reader-line)] px-4 py-3 sm:px-5">
      <div>
        <h2 id="article-annotations-title" class="reader-display text-xl font-bold">
          {{ draft ? (draft.revision ? '编辑批注' : '添加批注') : '我的批注' }}
        </h2>
        <p class="mt-1 text-sm text-[var(--reader-muted)]">批注保存在服务器，仅站长登录后可见。</p>
      </div>
      <button class="annotation-close" type="button" aria-label="关闭批注" autofocus :disabled="busy" @click="dialog?.close()">
        ×
      </button>
    </header>

    <div class="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
      <p v-if="message" role="status" class="mb-3 text-sm">{{ message }}</p>
      <div v-if="!token" class="space-y-3">
        <p class="text-sm">登录后台后即可保存和查看批注。</p>
        <NuxtLink :to="loginLink" class="annotation-primary">登录后台</NuxtLink>
      </div>
      <template v-else-if="draft">
        <blockquote class="annotation-quote mb-3">{{ draft.anchor.quote }}</blockquote>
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
      <ul v-else class="divide-y divide-[var(--reader-line)]">
        <li
          v-for="note in notes"
          :id="'article-note-' + note.id"
          :key="note.id"
          tabindex="-1"
          class="py-4 first:pt-0 last:pb-0"
        >
          <blockquote class="annotation-quote">{{ note.quote }}</blockquote>
          <div class="doc-body mt-3" v-html="note.content" />
          <div class="mt-3 flex flex-wrap items-center gap-x-4 text-sm">
            <button v-if="ranges.has(note.id)" type="button" class="annotation-text-action" @click="jumpTo(note)">定位到原文</button>
            <span v-else class="text-[var(--reader-muted)]">原文位置已变更</span>
            <button type="button" class="annotation-text-action" :disabled="busy" @click="edit(note)">编辑</button>
            <button type="button" class="annotation-text-action" :disabled="busy" @click="remove(note)">删除</button>
          </div>
        </li>
      </ul>
    </div>
  </dialog>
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
.annotation-text-action:disabled,
.annotation-close:disabled {
  opacity: 0.55;
}

.annotation-close {
  @apply grid size-10 shrink-0 place-items-center rounded-md text-2xl leading-none;
  border: 1px solid var(--reader-line);
}

.annotation-text-action {
  @apply min-h-9 underline-offset-4 hover:underline;
  color: var(--reader-accent);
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
}

.annotation-dialog {
  width: min(38rem, calc(100% - 1.5rem));
  max-height: min(44rem, calc(100dvh - 1.5rem));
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

.annotation-quote {
  @apply line-clamp-3 break-words border-l-2 pl-3 text-sm;
  border-color: var(--reader-accent);
  color: var(--reader-muted);
}

:global(::highlight(blog-annotations)) { background-color: rgb(205 153 55 / 36%); }
</style>
