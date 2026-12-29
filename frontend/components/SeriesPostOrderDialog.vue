<script setup lang="ts">
const props = defineProps<{ series: string }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const token = useCookie<string | null>('admin_token')
const api = useSeriesPostOrderApi(() => token.value)
const dialog = ref<HTMLDialogElement>()
const order = ref<Awaited<ReturnType<typeof api.get>>>()
const busy = ref(false)
const message = ref('')
const changed = computed(() => order.value?.articles.some((post, i) => post.id !== order.value!.postIds[i]))

async function load() {
  busy.value = true
  message.value = ''
  try {
    order.value = await api.get(props.series)
  } catch {
    message.value = '无法读取系列文章，请重新加载。'
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  dialog.value?.showModal()
  void load()
})

async function move(index: number, offset: number, event: MouseEvent) {
  const rows = order.value?.articles
  if (!rows?.[index + offset] || busy.value) return
  const row = (event.currentTarget as HTMLElement).closest('li')
  const [post] = rows.splice(index, 1)
  rows.splice(index + offset, 0, post)
  await nextTick()
  row?.scrollIntoView({ block: 'nearest' })
}

async function save() {
  if (!order.value || busy.value || !changed.value) return
  busy.value = true
  const { series, revision, articles } = order.value
  try {
    await api.save({ series, revision, postIds: articles.map(post => post.id) })
    emit('saved')
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    message.value = status === 409 ? '系列内容或顺序已变化，请重新加载后再调整。'
      : status === 401 ? '登录已过期，请重新登录。' : '保存失败，请重试。'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialog" aria-labelledby="sort-title"
    class="max-h-[85dvh] w-[min(42rem,94vw)] rounded-xl bg-[var(--reader-paper)] p-0 text-[var(--reader-ink)] backdrop:bg-black/40 open:flex open:flex-col"
    @cancel.prevent="!busy && emit('close')"
  >
    <header class="border-b border-[var(--reader-line)] p-4">
      <h2 id="sort-title" class="font-bold">{{ series }} · 文章排序</h2>
      <p class="mt-1 text-sm text-[var(--reader-muted)]">{{ order ? '全部 ' + order.articles.length + ' 篇已发布且收录的文章' : busy ? '正在加载…' : '' }}</p>
    </header>
    <ol class="min-h-0 divide-y divide-[var(--reader-line)] overflow-y-auto overscroll-contain px-4">
      <li v-for="(post, i) in order?.articles" :key="post.id" class="flex items-center gap-2 py-2">
        <span class="w-7 shrink-0 text-right text-sm tabular-nums text-[var(--reader-muted)]">{{ i + 1 }}</span>
        <div class="min-w-0 flex-1 break-words text-sm">
          <p v-if="post.topic" class="text-xs text-[var(--reader-muted)]">{{ post.topic }}</p>
          {{ post.title }}
        </div>
        <button
          v-for="offset in [-1, 1]" :key="offset" type="button"
          :aria-label="(offset < 0 ? '上移' : '下移') + post.title"
          :disabled="busy || !order?.articles[i + offset]"
          class="size-9 shrink-0 rounded border border-[var(--reader-line)] hover:text-[var(--reader-accent)] disabled:opacity-30"
          @click="move(i, offset, $event)"
        >{{ offset < 0 ? '↑' : '↓' }}</button>
      </li>
    </ol>
    <footer class="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--reader-line)] p-4 text-sm">
      <p v-if="message" role="alert" class="w-full">
        {{ message }} <button type="button" class="underline" :disabled="busy" @click="load">重新加载</button>
      </p>
      <button type="button" :disabled="busy && !!order" @click="emit('close')">取消</button>
      <button type="button" class="rounded bg-[var(--reader-ink)] px-4 py-2 text-[var(--reader-paper)] disabled:opacity-40" :disabled="busy || !changed" @click="save">保存顺序</button>
    </footer>
  </dialog>
</template>
