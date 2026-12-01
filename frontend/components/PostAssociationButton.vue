<script setup lang="ts">
import type { AssociatedPost } from '~/composables/useApi'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ postId: number; count: number; title: string }>()
const api = usePostAssociationsApi()
const dialog = ref<HTMLDialogElement | null>(null)
const open = ref(false)
const loading = ref(false)
const failed = ref(false)
const articles = shallowRef<AssociatedPost[]>([])
let request = 0

async function load() {
  const version = ++request
  loading.value = true
  failed.value = false
  try {
    const result = await api.list(props.postId)
    if (version === request) articles.value = result
  } catch {
    if (version === request) failed.value = true
  } finally {
    if (version === request) loading.value = false
  }
}

async function show() {
  open.value = true
  await nextTick()
  dialog.value?.showModal()
  void load()
}

function close() {
  open.value = false
  articles.value = []
  request++
}

function closeOnBackdrop(event: MouseEvent) {
  if (event.target === dialog.value) dialog.value?.close()
}
</script>

<template>
  <button
    v-bind="$attrs"
    type="button"
    aria-haspopup="dialog"
    class="relative z-10 inline-flex min-h-7 items-center gap-1 text-sm text-[var(--reader-accent)] underline-offset-4 hover:underline"
    @click="show"
  >
    关联 <span class="tabular-nums">{{ count }}</span> 篇
  </button>
  <dialog
    v-if="open"
    ref="dialog"
    aria-label="关联文章"
    class="association-dialog overflow-hidden rounded-xl border border-[var(--reader-line)] bg-[var(--reader-paper)] p-0 text-[var(--reader-ink)] shadow-2xl open:flex open:flex-col"
    @close="close"
    @click="closeOnBackdrop"
  >
    <header class="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--reader-line)] bg-[var(--reader-surface)] p-4">
      <div class="min-w-0">
        <h2 class="reader-display text-xl font-bold">关联文章</h2>
        <p class="mt-1 break-words text-sm text-[var(--reader-muted)]">{{ title }}</p>
      </div>
      <button
        type="button"
        autofocus
        aria-label="关闭关联文章"
        class="grid size-10 shrink-0 place-items-center rounded-md border border-[var(--reader-line)] text-2xl leading-none hover:text-[var(--reader-accent)]"
        @click="dialog?.close()"
      >×</button>
    </header>
    <div class="min-h-0 overflow-y-auto overscroll-contain px-4 py-3">
      <p v-if="loading" role="status" class="py-2 text-sm text-[var(--reader-muted)]">正在读取关联文章…</p>
      <div v-else-if="failed" class="flex flex-wrap items-center gap-2 py-2 text-sm">
        <p role="status">暂时无法读取关联文章。</p>
        <button type="button" class="text-[var(--reader-accent)] underline" @click="load">重试</button>
      </div>
      <p v-else-if="!articles.length" class="py-2 text-sm text-[var(--reader-muted)]">暂无关联文章。</p>
      <ul v-else class="divide-y divide-[var(--reader-line)]">
        <li v-for="article in articles" :key="article.id">
          <NuxtLink
            :to="`/blog/${article.slug}`"
            :prefetch="false"
            class="reader-display flex min-h-11 items-baseline gap-3 break-words py-2.5 hover:text-[var(--reader-accent)]"
            @click="dialog?.close()"
          >
            <span class="min-w-0 flex-1">{{ article.title }}</span>
            <span aria-hidden="true" class="shrink-0 text-sm text-[var(--reader-accent)]">↗</span>
          </NuxtLink>
        </li>
      </ul>
    </div>
  </dialog>
</template>

<style scoped>
.association-dialog {
  width: min(38rem, calc(100% - 1.5rem));
  max-height: min(40rem, calc(100dvh - 1.5rem));
}
.association-dialog::backdrop { background: rgb(27 21 16 / 61%); }
</style>
