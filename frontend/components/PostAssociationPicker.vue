<script setup lang="ts">
import type { PostAssociationOption } from '~/composables/useApi'

const selected = defineModel<PostAssociationOption[]>({ required: true })
const props = defineProps<{ excludeId?: number }>()
const token = useCookie<string | null>('admin_token')
const api = usePostAssociationsApi(() => token.value)
const picker = ref<HTMLDetailsElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)
const options = shallowRef<PostAssociationOption[] | null>(null)
const search = ref('')
const loading = ref(false)
const failed = ref(false)
const selectedIds = computed(() => new Set(selected.value.map(article => article.id)))

const filtered = computed(() => {
  const query = search.value.normalize('NFKC').trim().toLowerCase()
  return (options.value ?? []).filter(article => article.id !== props.excludeId
    && [article.title, article.slug, article.series ?? ''].some(value =>
      value.normalize('NFKC').toLowerCase().includes(query),
    ))
})

async function loadOptions() {
  if (loading.value) return
  failed.value = false
  loading.value = true
  try {
    options.value = await api.options()
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

function opened() {
  if (!picker.value?.open) return
  searchInput.value?.focus()
  if (!options.value) void loadOptions()
}

function close() {
  if (!picker.value?.open) return
  picker.value.open = false
  picker.value.querySelector('summary')?.focus()
}

function closeOutside(event: PointerEvent) {
  if (picker.value?.open && event.target instanceof Node && !picker.value.contains(event.target)) {
    picker.value.open = false
  }
}

onMounted(() => document.addEventListener('pointerdown', closeOutside))
onUnmounted(() => document.removeEventListener('pointerdown', closeOutside))

function toggle(article: PostAssociationOption) {
  selected.value = selectedIds.value.has(article.id)
    ? selected.value.filter(item => item.id !== article.id)
    : [...selected.value, article]
}
</script>

<template>
  <div class="space-y-2 text-sm">
    <div v-if="selected.length" class="flex flex-wrap gap-2">
      <button
        v-for="article in selected"
        :key="article.id"
        type="button"
        :aria-label="`移除关联 ${article.title}`"
        class="inline-flex max-w-full items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-xs text-slate-700 hover:text-slate-950 dark:border-ink-700 dark:bg-ink-800 dark:text-ink-200"
        @click="toggle(article)"
      >
        <span class="min-w-0 truncate">{{ article.title }}</span>
        <span v-if="!article.published" class="shrink-0 text-slate-500 dark:text-ink-400">草稿</span>
        <span aria-hidden="true">×</span>
      </button>
    </div>
    <details ref="picker" class="relative max-w-xl" @toggle="opened" @keydown.esc.stop="close">
      <summary class="association-summary inline-flex min-h-10 cursor-pointer items-center rounded-md border border-slate-200 px-3 text-slate-700 hover:bg-slate-50 dark:border-ink-700 dark:text-ink-100 dark:hover:bg-ink-800">
        添加关联
      </summary>
      <div class="absolute inset-x-0 top-full z-20 mt-2 rounded-md border border-slate-200 bg-white p-2 shadow-lg dark:border-ink-600 dark:bg-ink-800">
        <input
          ref="searchInput"
          v-model="search"
          type="search"
          aria-label="搜索关联文章"
          placeholder="搜索文章标题、系列"
          class="w-full rounded-md border border-slate-200 bg-transparent px-3 py-2 text-sm text-slate-900 dark:border-ink-600 dark:text-ink-100"
        />
        <p v-if="loading" role="status" class="p-3 text-slate-500 dark:text-ink-400">正在读取文章…</p>
        <div v-else-if="failed" class="flex flex-wrap items-center gap-2 p-3">
          <p role="status" class="text-slate-600 dark:text-ink-300">暂时无法读取文章，请确认已登录。</p>
          <button type="button" class="underline" @click="loadOptions">重试</button>
        </div>
        <p v-else-if="!filtered.length" role="status" class="p-3 text-slate-500 dark:text-ink-400">没有匹配的文章。</p>
        <ul v-else aria-label="可关联的文章" class="mt-1 max-h-64 space-y-0.5 overflow-y-auto overscroll-contain">
          <li v-for="article in filtered" :key="article.id">
            <button
              type="button"
              :aria-pressed="selectedIds.has(article.id)"
              class="flex min-h-10 w-full items-center gap-2 rounded px-2 py-2 text-left text-slate-800 hover:bg-slate-100 aria-pressed:bg-slate-100 dark:text-ink-100 dark:hover:bg-ink-700 dark:aria-pressed:bg-ink-700"
              @click="toggle(article)"
            >
              <span class="min-w-0 flex-1 break-words">{{ article.title }}</span>
              <span v-if="!article.published" class="shrink-0 text-xs text-slate-500 dark:text-ink-300">草稿</span>
              <span class="w-4 shrink-0" aria-hidden="true">{{ selectedIds.has(article.id) ? '✓' : '' }}</span>
            </button>
          </li>
        </ul>
      </div>
    </details>
  </div>
</template>

<style scoped>
.association-summary::-webkit-details-marker { display: none; }
</style>
