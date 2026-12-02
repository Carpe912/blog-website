<script setup lang="ts">
import { indexArticleGroups, type ArchivePost, type ArticleGroup, type ArticlePosition } from '~/utils/articleSeries'

definePageMeta({ layout: 'default' })

const config = useRuntimeConfig()
const postsApi = usePostsApi()

// ── 显示方式：卡片 / 列表 ────────────────────────────────────────────────
// 默认列表（信息密度高、按系列分组好扫读），需要摘要卡片时再切到卡片视图。
// 列表在前，和默认视图保持一致。
const viewOptions = [
  { value: 'list', label: '列表视图' },
  { value: 'card', label: '卡片视图' },
] as const
type ViewMode = typeof viewOptions[number]['value']
const viewPreference = useCookie<ViewMode>('blog-archive-view', {
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax',
})
const view = computed<ViewMode>({
  get: () => (viewPreference.value === 'card' ? 'card' : 'list'),
  set: value => { viewPreference.value = value },
})

useSeoMeta({
  title: config.public.siteName,
  description: config.public.siteDescription,
  ogTitle: config.public.siteName,
  ogDescription: config.public.siteDescription,
})

const { data: postsData, error } = await useAsyncData('listed-posts', () =>
  postsApi.list({ published: 'true', listed: 'true', limit: 1000 }),
  {
    // 从详情页返回首页时复用已加载的列表，避免每次都重新拉全量数据
    getCachedData: key => useNuxtApp().payload.data[key] ?? useNuxtApp().static.data[key],
  },
)

const allPosts = computed<ArchivePost[]>(() => {
  const list = (postsData.value?.data ?? []) as ArchivePost[]
  // 列表统一按创建时间倒序，避免接口排序变化导致顺序不稳
  return [...list].sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
})

const articleGroups = computed(() => indexArticleGroups(allPosts.value))

const searchQuery = useState('blog-search', () => '')
const query = computed(() => searchQuery.value.trim())
const searchResults = ref<ArchivePost[]>([])
const searchTotal = ref(0)
const searchPage = ref(0)
const searching = ref(false)
const searchFailed = ref(false)
const SEARCH_PAGE_SIZE = 20
const hasMoreSearchResults = computed(() => searchPage.value * SEARCH_PAGE_SIZE < searchTotal.value)
const searchSentinel = ref<HTMLElement | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchRequest = 0

function queueSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  const request = ++searchRequest
  searchResults.value = []
  searchTotal.value = 0
  searchPage.value = 0
  searchFailed.value = false
  searching.value = Boolean(query.value)
  if (query.value) searchTimer = setTimeout(() => loadSearchPage(1, request), 250)
}

async function loadSearchPage(page: number, request = searchRequest) {
  const postIds = scopedPosts.value?.map(post => post.id)
  if (postIds?.length === 0) {
    searching.value = false
    return
  }
  searching.value = true
  searchFailed.value = false
  try {
    const { posts, total } = await postsApi.search(query.value, SEARCH_PAGE_SIZE, page, postIds, true)
    if (request !== searchRequest) return
    const previous = page === 1 ? [] : searchResults.value
    const displayedIds = new Set(previous.map(post => post.id))
    searchResults.value = [...previous, ...posts.filter(post => !displayedIds.has(post.id))]
    searchTotal.value = total
    searchPage.value = page
  } catch {
    if (request === searchRequest) searchFailed.value = true
  } finally {
    if (request === searchRequest) searching.value = false
  }
}

watch(searchSentinel, (element, _, onCleanup) => {
  if (!element) return
  const request = searchRequest
  // 加载失败后，等读者再次滚动到这里再重试，避免连续发请求。
  let canLoad = !searchFailed.value
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) {
      canLoad = true
      return
    }
    if (!canLoad || searching.value || request !== searchRequest) return
    observer.disconnect()
    void loadSearchPage(searchPage.value + 1, request)
  }, { rootMargin: '0px 0px 300px' })
  observer.observe(element)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

onMounted(queueSearch)
onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer)
  searchRequest += 1
})

const UNSECTIONED_KEY = 'unsectioned'
const INDEPENDENT_LABEL = '独立文章'
const activeSeries = useState<string[]>('blog-archive-series', () => [])
const activeTags = useState<string[]>('blog-tags', () => [])
const tagFiltersOpen = ref(false)
const selectedSeries = computed(() => new Set(activeSeries.value))
const seriesBySlug = computed(() => new Map(Array.from(articleGroups.value.positions, ([slug, positions]) =>
  [slug, positions.filter(position => position.kind === 'series')] as const,
)))

const seriesOptions = computed(() => {
  const counts = new Map<string, number>()
  for (const post of allPosts.value) {
    const series = seriesBySlug.value.get(post.slug)
    const keys = series?.length ? series.map(position => position.groupKey) : [UNSECTIONED_KEY]
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Array.from(counts, ([value, count]) => ({
    value,
    label: articleGroups.value.byKey.get(value)?.title ?? INDEPENDENT_LABEL,
    count,
  })).sort((a, b) => compareSeriesOrder(a.value, b.value))
})

const allTags = computed(() => {
  const map = new Map<string, number>()
  for (const post of allPosts.value) {
    for (const tag of post.tags ?? []) {
      map.set(tag.name, (map.get(tag.name) ?? 0) + 1)
    }
  }
  return [...map.entries()]
    .map(([value, count]) => ({ value, label: `#${value}`, count }))
    // 按使用次数倒序；同频时按字符串码点排序。
    // 不能用 localeCompare：Node 与浏览器的中文排序规则不同，会导致 SSR 与客户端渲染顺序不一致
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
})

const selectedFilters = computed(() => [
  ...seriesOptions.value.filter(({ value }) => selectedSeries.value.has(value))
    .map(({ value, label }) => ({ key: value, label, remove: () => toggleSeries(value) })),
  ...activeTags.value.map(name => ({ key: `tag:${name}`, label: `#${name}`, remove: () => removeTag(name) })),
])

const scopedPosts = computed(() => {
  const tags = new Set(activeTags.value)
  const series = selectedSeries.value
  if (!tags.size && !series.size) return null
  return allPosts.value.filter((post) => {
    if (tags.size && !post.tags?.some(tag => tags.has(tag.name))) return false
    if (!series.size) return true
    const memberships = seriesBySlug.value.get(post.slug)
    return memberships?.length
      ? memberships.some(position => series.has(position.groupKey))
      : series.has(UNSECTIONED_KEY)
  })
})
const filteredPosts = computed(() => scopedPosts.value ?? allPosts.value)
watch([query, scopedPosts], queueSearch)

const openCatalog = shallowRef<{ group: ArticleGroup; currentSlug?: string } | null>(null)

function openArticleCatalog(slug: string, groupKey: string) {
  const group = articleGroups.value.byKey.get(groupKey)
  if (group) openCatalog.value = { group, currentSlug: slug }
}

// 归档按系列分组（卡片和列表共用）：一篇文章只归入第一个匹配的系列，
// 没有系列的统一落到「独立文章」组；组内按篇目序号，组间按最近更新排，兜底组固定最后。
interface ArchiveRow {
  post: ArchivePost
  position?: ArticlePosition
  topic?: ArticlePosition
}

interface ArchiveSection {
  key: string
  title: string
  group?: ArticleGroup
  rows: ArchiveRow[]
  latest: number
}

const showSeriesNumber = computed(() => !query.value || selectedSeries.value.size === 1)

function archiveRow(post: ArchivePost): ArchiveRow {
  const positions = articleGroups.value.positions.get(post.slug) ?? []
  const selected = selectedSeries.value
  const position = seriesBySlug.value.get(post.slug)?.find(series => !selected.size || selected.has(series.groupKey))
  return {
    post,
    position,
    topic: positions.find(entry => entry.kind === 'topic' && entry.parentSeries === position?.title),
  }
}

// 系列之间的顺序可以手动拖拽调整，顺序记在 cookie 里（独立文章组不参与，固定最后）
const sectionOrder = useCookie<string[]>('blog-section-order', {
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax',
})
const orderIndex = computed(() => {
  const index = new Map<string, number>()
  for (const [position, key] of (sectionOrder.value ?? []).entries()) index.set(key, position)
  return index
})

function compareSeriesOrder(a: string, b: string) {
  if (a === UNSECTIONED_KEY || b === UNSECTIONED_KEY) {
    return Number(a === UNSECTIONED_KEY) - Number(b === UNSECTIONED_KEY)
  }
  const order = orderIndex.value
  const ai = order.get(a) ?? Infinity
  const bi = order.get(b) ?? Infinity
  return ai === bi ? 0 : ai - bi
}

watch(seriesOptions, (options) => {
  const available = new Set(options.map(({ value }) => value))
  const current = activeSeries.value.filter(key => available.has(key))
  if (current.length !== activeSeries.value.length) activeSeries.value = current
}, { immediate: true })

const draggingSection = ref<string | null>(null)
const dragOverSection = ref<string | null>(null)

function startSectionDrag(event: DragEvent, key: string) {
  draggingSection.value = key
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', key)
  }
}

function dragSectionOver(event: DragEvent, key: string) {
  if (!draggingSection.value || draggingSection.value === key) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragOverSection.value = key
}

function dropSection(key: string) {
  const from = draggingSection.value
  draggingSection.value = null
  dragOverSection.value = null
  if (!from || from === key) return

  // 只在系列之间重排，独立文章组不参与
  const keys = sections.value.map(section => section.key).filter(k => k !== UNSECTIONED_KEY)
  const fromIndex = keys.indexOf(from)
  const toIndex = keys.indexOf(key)
  if (fromIndex < 0 || toIndex < 0) return
  keys.splice(toIndex, 0, keys.splice(fromIndex, 1)[0])
  sectionOrder.value = keys
}

function endSectionDrag() {
  draggingSection.value = null
  dragOverSection.value = null
}

const sections = computed<ArchiveSection[]>(() => {
  const map = new Map<string, ArchiveSection>()
  for (const post of filteredPosts.value) {
    const row = archiveRow(post)
    const series = row.position
    const key = series?.groupKey ?? UNSECTIONED_KEY
    let section = map.get(key)
    if (!section) {
      section = {
        key,
        title: series?.title ?? INDEPENDENT_LABEL,
        group: series ? articleGroups.value.byKey.get(series.groupKey) : undefined,
        rows: [],
        latest: 0,
      }
      map.set(key, section)
    }
    section.rows.push(row)
    section.latest = Math.max(section.latest, Date.parse(post.createdAt) || 0)
  }

  // 组内按篇目序号升序，读起来和目录一致；没有序号的（独立文章）保持时间倒序
  for (const section of map.values()) {
    section.rows.sort((a, b) => (a.position?.index ?? 0) - (b.position?.index ?? 0))
  }

  return [...map.values()].sort((a, b) => compareSeriesOrder(a.key, b.key) || b.latest - a.latest)
})

const displayedSections = computed<ArchiveSection[]>(() => {
  if (!query.value) return sections.value
  const rows = searchResults.value.map(archiveRow)
  if (rows.length === 0) return []
  return [{
    key: 'search-results',
    title: '搜索结果',
    rows,
    latest: 0,
  }]
})

// 折叠状态按分组 key 记录，默认全部展开
const collapsedSections = ref<Set<string>>(new Set())

function toggleSection(key: string) {
  const next = new Set(collapsedSections.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedSections.value = next
}

const allCollapsed = computed(() =>
  sections.value.length > 0
  && sections.value.every(section => collapsedSections.value.has(section.key)),
)

function toggleAllSections() {
  collapsedSections.value = allCollapsed.value
    ? new Set()
    : new Set(sections.value.map(section => section.key))
}

function toggleSeries(key: string) {
  if (selectedSeries.value.has(key)) {
    activeSeries.value = activeSeries.value.filter(value => value !== key)
    return
  }
  activeSeries.value = [...activeSeries.value, key]
  if (collapsedSections.value.has(key)) toggleSection(key)
}

function toggleTag(name: string) {
  activeTags.value = activeTags.value.includes(name)
    ? activeTags.value.filter((n) => n !== name)
    : [...activeTags.value, name]
}

function removeTag(name: string) {
  activeTags.value = activeTags.value.filter((n) => n !== name)
}

const statusText = computed(() => {
  if (query.value) {
    if (!searchPage.value && searching.value) return '搜索中…'
    if (!searchPage.value && searchFailed.value) return '搜索失败'
    return `${searchTotal.value} 篇匹配`
  }
  if (scopedPosts.value) return `${filteredPosts.value.length} 篇`
  return `${allPosts.value.length} 篇文章`
})

function formatSeriesPosition({ index, total }: ArticlePosition) {
  return `${String(index).padStart(2, '0')}/${String(total).padStart(2, '0')}`
}

function formatDate(date: string) {
  const d = new Date(date)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}.${m}.${day}`
}
</script>

<template>
  <div class="archive-wide pb-20 pt-5 sm:pt-8">
    <h1 class="sr-only">文章</h1>

    <section aria-label="文章">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label class="archive-search flex w-full shrink-0 items-center gap-2 rounded-md border border-[var(--reader-line)] bg-[var(--reader-surface)] px-3.5 text-[var(--reader-muted)] sm:w-72 lg:w-80 lg:focus-within:w-[40rem]">
          <svg aria-hidden="true" class="size-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
          </svg>
          <input
            v-model="searchQuery"
            type="search"
            aria-label="搜索文章"
            placeholder="搜索关键词或技术问题"
            class="min-h-10 min-w-0 flex-1 rounded-sm bg-transparent text-base text-[var(--reader-ink)] placeholder:text-[var(--reader-muted)]"
          />
        </label>
        <div class="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          <span role="status" class="mr-auto whitespace-nowrap text-sm tabular-nums text-[var(--reader-muted)]">
            {{ error && !query ? '文章' : statusText }}
          </span>
          <button
            v-if="!query && sections.length > 1"
            type="button"
            class="flex min-h-[2.625rem] shrink-0 items-center rounded-md border border-[var(--reader-line)] px-2.5 text-sm text-[var(--reader-muted)] transition-colors hover:text-[var(--reader-ink)]"
            :title="allCollapsed ? '展开所有分组' : '折叠所有分组后可拖动调整系列顺序'"
            @click="toggleAllSections"
          >
            {{ allCollapsed ? '全部展开' : '全部折叠' }}
          </button>
          <fieldset class="flex shrink-0 self-start gap-0.5 rounded-md border border-[var(--reader-line)] p-0.5">
            <legend class="sr-only">显示方式</legend>
            <button
              v-for="option in viewOptions"
              :key="option.value"
              type="button"
              class="view-toggle grid size-9 place-items-center rounded transition-colors"
              :aria-pressed="view === option.value"
              :title="option.label"
              @click="view = option.value"
            >
              <svg v-if="option.value === 'card'" aria-hidden="true" class="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="3" y="3" width="6" height="6" rx="1" />
                <rect x="11" y="3" width="6" height="6" rx="1" />
                <rect x="3" y="11" width="6" height="6" rx="1" />
                <rect x="11" y="11" width="6" height="6" rx="1" />
              </svg>
              <svg v-else aria-hidden="true" class="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <path d="M3 5.5h2M8 5.5h9M3 10h2M8 10h9M3 14.5h2M8 14.5h9" />
              </svg>
              <span class="sr-only">{{ option.label }}</span>
            </button>
          </fieldset>
        </div>
      </div>

      <div v-if="seriesOptions.length || allTags.length" class="mt-2.5 flex items-start justify-end gap-2 border-y border-[var(--reader-line)] py-2 sm:gap-4">
        <ArchiveFilters
          v-if="seriesOptions.length"
          class="min-w-0 flex-1 py-1"
          label="系列筛选"
          all-label="全部系列"
          :options="seriesOptions"
          :selected="activeSeries"
          @toggle="toggleSeries"
          @clear="activeSeries = []"
        />
        <button
          v-if="allTags.length"
          type="button"
          aria-label="标签筛选"
          :aria-expanded="tagFiltersOpen"
          aria-controls="archive-tag-filters"
          class="flex min-h-8 shrink-0 items-center gap-1 rounded-md border border-[var(--reader-line)] px-2.5 text-sm transition-colors hover:text-[var(--reader-ink)]"
          :class="tagFiltersOpen || activeTags.length ? 'bg-[var(--reader-surface)] text-[var(--reader-ink)]' : 'text-[var(--reader-muted)]'"
          @click="tagFiltersOpen = !tagFiltersOpen"
        >
          标签
          <svg aria-hidden="true" class="size-3.5" :class="tagFiltersOpen && 'rotate-180'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="m4 6 4 4 4-4" />
          </svg>
        </button>
      </div>

      <div v-if="allTags.length" id="archive-tag-filters" :hidden="!tagFiltersOpen">
        <ArchiveFilters
          v-if="tagFiltersOpen"
          class="mt-2 max-h-48 overflow-y-auto rounded-md border border-[var(--reader-line)] bg-[var(--reader-surface)] px-3 py-2"
          label="标签筛选"
          all-label="全部标签"
          :compact="false"
          :options="allTags"
          :selected="activeTags"
          @toggle="toggleTag"
          @clear="activeTags = []"
        />
      </div>

      <div v-if="selectedFilters.length" aria-label="已选筛选" role="group" class="mt-2 flex flex-wrap gap-1.5">
        <button
          v-for="filter in selectedFilters"
          :key="filter.key"
          type="button"
          class="tag-text inline-flex max-w-full items-center gap-1 rounded-sm border border-[var(--reader-line)] bg-[var(--reader-surface)] px-2 py-0.5 text-[13px] leading-5 text-[var(--reader-ink)] transition-colors hover:border-[var(--reader-accent)] hover:text-[var(--reader-accent)]"
          :aria-label="`取消筛选 ${filter.label}`"
          @click="filter.remove()"
        >
          <span class="truncate">{{ filter.label }}</span>
          <span aria-hidden="true" class="text-sm leading-none opacity-60">×</span>
        </button>
      </div>

      <div v-if="displayedSections.length" class="mt-4 space-y-7">
        <section
          v-for="section in displayedSections"
          :key="section.key"
          class="archive-section"
          :class="[
            draggingSection === section.key && 'is-dragging',
            dragOverSection === section.key && 'is-drop-target',
          ]"
          @dragover="dragSectionOver($event, section.key)"
          @drop.prevent="dropSection(section.key)"
        >
          <header v-if="!query" class="archive-section-head flex items-start gap-3 pb-3">
            <button
              type="button"
              class="group/head flex min-w-0 max-w-full items-start gap-2 text-left"
              :class="collapsedSections.has(section.key) ? 'flex-none' : 'flex-1'"
              :aria-expanded="!collapsedSections.has(section.key)"
              :aria-controls="`section-${section.key}`"
              @click="toggleSection(section.key)"
            >
              <svg
                aria-hidden="true"
                class="archive-section-chevron mt-1 h-3.5 w-3.5 shrink-0 text-[var(--reader-muted)]"
                :class="collapsedSections.has(section.key) && 'is-collapsed'"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
              >
                <path d="m4 6 4 4 4-4" />
              </svg>
              <span class="min-w-0 flex-1">
                <span class="reader-display block text-base font-bold leading-snug transition-colors group-hover/head:text-[var(--reader-accent)]">{{ section.title }}</span>
                <span class="mt-1 block text-[11px] tracking-[0.12em] text-[var(--reader-muted)]">
                  {{ section.group ? '系列' : '未归入系列' }} · <span class="tabular-nums">{{ section.rows.length }} 篇</span>
                </span>
              </span>
            </button>
            <button
              v-if="!selectedSeries.size && section.key !== UNSECTIONED_KEY && collapsedSections.has(section.key)"
              type="button"
              draggable="true"
              class="section-drag hidden shrink-0 cursor-grab self-center rounded p-1.5 text-[var(--reader-muted)] transition-colors hover:text-[var(--reader-ink)] active:cursor-grabbing lg:block"
              aria-label="拖动调整系列顺序"
              title="拖动调整系列顺序"
              @click.stop
              @dragstart="startSectionDrag($event, section.key)"
              @dragend="endSectionDrag"
            >
              <svg class="h-4 w-4" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <circle cx="6" cy="4" r="1.4" />
                <circle cx="10" cy="4" r="1.4" />
                <circle cx="6" cy="8" r="1.4" />
                <circle cx="10" cy="8" r="1.4" />
                <circle cx="6" cy="12" r="1.4" />
                <circle cx="10" cy="12" r="1.4" />
              </svg>
            </button>
          </header>

          <div v-show="!collapsedSections.has(section.key)" :id="`section-${section.key}`">
            <ul v-if="view === 'card'" class="archive-cards grid gap-4 sm:gap-5">
              <li
                v-for="row in section.rows"
                :key="row.post.id"
                class="group relative flex min-h-48 min-w-0 flex-col rounded-xl border border-[var(--reader-line)] bg-[var(--reader-surface)] p-5 transition-colors focus-within:border-[var(--reader-accent)] hover:border-[var(--reader-accent)]"
              >
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-[var(--reader-muted)]">
                  <time :datetime="row.post.createdAt">{{ formatDate(row.post.createdAt) }}</time>
                  <span class="ml-auto">{{ row.post.readingTime ?? 1 }} 分钟阅读</span>
                  <span aria-hidden="true" class="text-base leading-none text-[var(--reader-accent)]">↗</span>
                </div>
                <h2 class="reader-display mt-3 text-xl font-bold leading-snug">
                  <NuxtLink
                    :to="`/blog/${row.post.slug}`"
                    class="transition-colors group-hover:text-[var(--reader-accent)] after:absolute after:inset-0 after:rounded-xl after:content-['']"
                  >
                    <span class="line-clamp-3">{{ row.post.title }}</span>
                  </NuxtLink>
                </h2>
                <PostAssociationButton
                  v-if="row.post.associatedCount"
                  :post-id="row.post.id"
                  :count="row.post.associatedCount"
                  :title="row.post.title"
                  class="mt-1 self-start"
                />
                <NuxtLink
                  v-if="row.post.matchedHeading"
                  :to="{ path: `/blog/${row.post.slug}`, hash: `#${row.post.matchedHeading.id}` }"
                  class="relative z-10 mt-2 break-words text-sm text-[var(--reader-accent)] hover:underline"
                >
                  命中章节 · {{ row.post.matchedHeading.text }}
                </NuxtLink>
                <div v-if="row.topic || row.post.tags?.length" class="mt-auto pt-4">
                  <div v-if="row.topic" role="group" aria-label="文章归属" class="card-placement">
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      class="relative z-10 flex min-h-6 w-full items-baseline gap-1.5 rounded-sm py-0.5 text-left hover:text-[var(--reader-ink)]"
                      @click="openArticleCatalog(row.post.slug, row.topic.groupKey)"
                    >
                      <span class="card-placement-label">专题</span>
                      <span class="min-w-0 flex-1 truncate font-medium" :title="row.topic.title">{{ row.topic.title }}</span>
                      <span class="shrink-0 tabular-nums">{{ row.topic.index }}/{{ row.topic.total }}</span>
                    </button>
                  </div>
                  <div v-if="row.post.tags?.length" role="group" aria-label="文章标签" class="tag-text mt-1.5 flex flex-wrap items-center gap-x-2.5 text-[11px] leading-5 text-[var(--reader-muted)]">
                    <button
                      v-for="tag in row.post.tags"
                      :key="tag.id"
                      type="button"
                      class="relative z-10 max-w-full truncate transition-colors hover:text-[var(--reader-accent)]"
                      :class="activeTags.includes(tag.name) && 'font-medium text-[var(--reader-accent)]'"
                      :aria-pressed="activeTags.includes(tag.name)"
                      @click="toggleTag(tag.name)"
                    >
                      #{{ tag.name }}
                    </button>
                  </div>
                </div>
              </li>
            </ul>

            <ul v-else class="archive-list">
              <li
                v-for="row in section.rows"
                :key="row.post.id"
                class="archive-row group relative flex items-baseline gap-2 border-b border-[var(--reader-line)] py-3 sm:gap-3"
              >
                <span v-if="row.position && showSeriesNumber" class="w-[7ch] shrink-0 whitespace-nowrap text-xs tabular-nums text-[var(--reader-muted)]">
                  <span aria-hidden="true">{{ formatSeriesPosition(row.position) }}</span>
                  <span class="sr-only">系列第 {{ row.position.index }} 篇，共 {{ row.position.total }} 篇</span>
                </span>
                <div class="min-w-0 flex-1">
                  <div class="break-words leading-snug">
                    <NuxtLink
                      :to="`/blog/${row.post.slug}`"
                      class="reader-display text-[15px] font-semibold transition-colors after:absolute after:inset-0 after:content-[''] group-hover:text-[var(--reader-accent)]"
                    >
                      {{ row.post.title }}
                    </NuxtLink>
                    <small v-if="row.topic" class="reader-display ml-2 inline-block max-w-[calc(100%_-_0.5rem)] align-baseline text-xs text-[var(--reader-muted)]">
                      {{ row.topic.title }}
                    </small>
                    <span v-if="row.post.tags?.length" role="group" aria-label="文章标签" class="tag-text">
                      <button
                        v-for="tag in row.post.tags"
                        :key="tag.id"
                        type="button"
                        class="relative z-10 ml-2 inline-block max-w-[calc(100%_-_0.5rem)] break-words align-baseline text-xs transition-colors hover:text-[var(--reader-accent)]"
                        :class="activeTags.includes(tag.name) ? 'font-medium text-[var(--reader-accent)]' : 'text-[var(--reader-muted)]'"
                        :aria-pressed="activeTags.includes(tag.name)"
                        @click="toggleTag(tag.name)"
                      >
                        #{{ tag.name }}
                      </button>
                    </span>
                  </div>
                  <span v-if="row.position && !showSeriesNumber" class="mt-1 block break-words text-xs tabular-nums text-[var(--reader-muted)]">
                    {{ row.position.title }} · <span class="whitespace-nowrap">{{ formatSeriesPosition(row.position) }}</span>
                  </span>
                  <PostAssociationButton
                    v-if="row.post.associatedCount"
                    :post-id="row.post.id"
                    :count="row.post.associatedCount"
                    :title="row.post.title"
                    class="mr-3"
                  />
                  <NuxtLink
                    v-if="row.post.matchedHeading"
                    :to="{ path: `/blog/${row.post.slug}`, hash: `#${row.post.matchedHeading.id}` }"
                    class="relative z-10 mt-1 inline-block max-w-full break-words text-sm text-[var(--reader-accent)] hover:underline"
                  >
                    命中章节 · {{ row.post.matchedHeading.text }}
                  </NuxtLink>
                  <span class="mt-1 flex flex-wrap items-baseline gap-x-2.5 text-xs tabular-nums text-[var(--reader-muted)] sm:hidden">
                    <time :datetime="row.post.createdAt">{{ formatDate(row.post.createdAt) }}</time>
                    <span>{{ row.post.readingTime ?? 1 }} 分钟</span>
                  </span>
                </div>
                <time class="hidden shrink-0 text-xs tabular-nums text-[var(--reader-muted)] sm:block" :datetime="row.post.createdAt">
                  {{ formatDate(row.post.createdAt) }}
                </time>
                <span class="hidden w-[4.5rem] shrink-0 text-right text-xs tabular-nums text-[var(--reader-muted)] sm:block">
                  {{ row.post.readingTime ?? 1 }} 分钟
                </span>
              </li>
            </ul>
          </div>
        </section>
      </div>

      <p v-else-if="!searching && !searchFailed" class="border-b border-[var(--reader-line)] py-16 text-center text-sm text-[var(--reader-muted)]">
        {{ error && !query ? '文章暂时无法加载' : query ? '没有找到匹配的文章' : scopedPosts ? '没有符合筛选条件的文章' : '暂无文章' }}
      </p>
      <p
        v-if="query && (searchFailed || (searching && searchPage > 0))"
        role="status"
        class="mt-6 text-center text-sm text-[var(--reader-muted)]"
      >
        <template v-if="!searchFailed">正在加载更多结果…</template>
        <template v-else-if="searchPage > 0">后续结果加载失败，向上滚动后再回来重试</template>
        <template v-else>搜索暂时不可用，请稍后重试</template>
      </p>
      <div v-if="query && hasMoreSearchResults && !searching" ref="searchSentinel" class="h-px" aria-hidden="true" />
    </section>
    <ArticleGroupDialog
      v-if="openCatalog"
      :group="openCatalog.group"
      :current-slug="openCatalog.currentSlug"
      @close="openCatalog = null"
    />
  </div>
</template>

<style scoped>
.archive-wide {
  padding-inline: clamp(1.25rem, 4vw, 2.5rem);
}

.archive-cards {
  /* 19rem 让 1440 宽排 4 列、1920 宽排 5 列；再宽也不至于碎成 7 列以上 */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr));
  grid-auto-rows: 1fr;
}

.archive-list {
  border-top: 1px solid var(--reader-line);
}

/* 折叠箭头：展开朝下，收起朝右 */
.archive-section-chevron {
  transition: transform 0.16s ease;
}

.archive-section-chevron.is-collapsed {
  transform: rotate(-90deg);
}

/* 拖拽排序：拖动中的组半透明，目标位置顶部画一条强调色线 */
.archive-section.is-dragging {
  opacity: 0.45;
}

.archive-section.is-drop-target {
  box-shadow: 0 -2px 0 var(--reader-accent);
}

.section-drag:focus-visible {
  outline: 2px solid var(--reader-accent);
  outline-offset: 2px;
}

.card-placement {
  color: var(--reader-muted);
  font-size: 0.6875rem;
  line-height: 1.45;
}

.card-placement-label {
  flex-shrink: 0;
}

.view-toggle {
  color: var(--reader-muted);
}

.view-toggle:hover {
  background: var(--reader-paper);
  color: var(--reader-ink);
}

.view-toggle[aria-pressed='true'] {
  background: var(--reader-surface);
  color: var(--reader-ink);
}

.view-toggle:focus-visible {
  outline: 2px solid var(--reader-accent);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: no-preference) {
  .archive-search {
    transition: width 320ms cubic-bezier(0.4, 0, 0.3, 1);
  }
}

.archive-search:focus-within {
  outline: 2px solid var(--reader-accent);
  outline-offset: 2px;
}

.archive-search input:focus {
  outline: none;
}

/* 标签统一用宋体，与站点标题一致 */
.tag-text {
  font-family: var(--reader-display);
}
</style>
