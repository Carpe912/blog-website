<script setup lang="ts">
import { archiveSeriesOrder, indexArticleGroups, type ArchivePost, type ArticleGroup, type ArticlePosition } from '~/utils/articleSeries'

const props = defineProps<{ ordering?: boolean }>()
const ordering = computed(() => props.ordering)

const config = useRuntimeConfig()
const postsApi = usePostsApi()
const adminToken = useCookie<string | null>('admin_token')
const archiveOrderApi = useArchiveSeriesOrderApi(() => adminToken.value)
const legacyOrder = useCookie<string[]>('blog-section-order', { readonly: true })
const editingSeries = ref('')
const savingOrder = ref(false)
const orderLoginRequired = ref(false)
const orderMessage = ref('')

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
  title: ordering.value ? '系列与文章排序' : config.public.siteName,
  description: config.public.siteDescription,
  ogTitle: config.public.siteName,
  ogDescription: config.public.siteDescription,
})

const postsRequest = useAsyncData('listed-posts', () =>
  postsApi.list({ published: 'true', listed: 'true', limit: 1000 }),
  {
    getCachedData: (key, app) => app.isHydrating ? app.payload.data[key] : undefined,
  },
)
const orderRequest = useAsyncData('archive-series-order', archiveOrderApi.get)
const [{ data: postsData, error, refresh: refreshPosts }, {
  data: sectionOrder, error: orderError, pending: loadingOrder, refresh: refreshOrder,
}] = await Promise.all([postsRequest, orderRequest])

const allPosts = computed<ArchivePost[]>(() => {
  const list = (postsData.value?.data ?? []) as ArchivePost[]
  // 列表统一按创建时间倒序，避免接口排序变化导致顺序不稳
  return [...list].sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
})

const articleGroups = computed(() => indexArticleGroups(allPosts.value, postsData.value?.seriesPostOrders))

async function onPostOrderSaved() {
  editingSeries.value = ''
  await refreshPosts()
  orderMessage.value = error.value ? '文章顺序已保存，请刷新页面查看。' : '文章顺序已保存'
}

const searchQuery = useState('blog-search', () => '')
const query = computed(() => ordering.value ? '' : searchQuery.value.trim())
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

onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer)
  searchRequest += 1
})

const UNSECTIONED_KEY = 'unsectioned'
const INDEPENDENT_LABEL = '独立文章'
const FILTERS_STORAGE_KEY = 'blog-archive-filters'
const activeSeries = useState<string[]>('blog-archive-series', () => [])
const activeTags = useState<string[]>('blog-tags', () => [])
const tagFiltersOpen = ref(false)
const selectedSeries = computed(() => new Set(activeSeries.value))
const seriesBySlug = computed(() => new Map(Array.from(articleGroups.value.positions, ([slug, positions]) =>
  [slug, positions.filter(position => position.kind === 'series')] as const,
)))

const seriesOptions = computed(() => {
  const counts = new Map<string, { count: number; firstPostId: number }>()
  for (const post of allPosts.value) {
    const series = seriesBySlug.value.get(post.slug)
    const keys = series?.length ? series.map(position => position.groupKey) : [UNSECTIONED_KEY]
    for (const key of keys) {
      const tally = counts.get(key)
      if (tally) {
        tally.count += 1
        tally.firstPostId = Math.min(tally.firstPostId, post.id)
      } else {
        counts.set(key, { count: 1, firstPostId: post.id })
      }
    }
  }

  const saved = new Map((sectionOrder.value?.keys ?? []).map((key, index) => [key, index]))
  return Array.from(counts, ([value, { count, firstPostId }]) => ({
    value,
    label: articleGroups.value.byKey.get(value)?.title ?? INDEPENDENT_LABEL,
    count,
    firstPostId,
  })).sort((a, b) =>
    Number(a.value === UNSECTIONED_KEY) - Number(b.value === UNSECTIONED_KEY)
    || (saved.get(a.value) ?? saved.size) - (saved.get(b.value) ?? saved.size)
    || (archiveSeriesOrder.get(a.value) ?? archiveSeriesOrder.size) - (archiveSeriesOrder.get(b.value) ?? archiveSeriesOrder.size)
    || a.firstPostId - b.firstPostId
    || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0),
  )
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

function availableSelections(values: unknown, options: { value: string }[]) {
  if (!Array.isArray(values)) return []
  const available = new Set(options.map(({ value }) => value))
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && available.has(value)))]
}

onMounted(() => {
  // 首次渲染与服务端保持一致，挂载后再读取浏览器里的筛选偏好。
  try {
    const stored = localStorage.getItem(FILTERS_STORAGE_KEY)
    if (stored && postsData.value) {
      const saved = JSON.parse(stored)
      activeSeries.value = availableSelections(saved?.series, seriesOptions.value)
      activeTags.value = availableSelections(saved?.tags, allTags.value)
    }
  } catch {
    // 本地存储不可用或旧值损坏时，仍可在当前页面筛选。
  }

  watch([activeSeries, activeTags], ([series, tags]) => {
    try {
      localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify({ series, tags }))
    } catch {
      // 浏览器禁用本地存储时保留当前筛选。
    }
  })

  queueSearch()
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
// 没有系列的统一落到「独立文章」组；组内按篇目序号，组间沿用系列筛选的顺序。
interface ArchiveRow {
  post: ArchivePost
  position?: ArticlePosition
  topic?: ArticlePosition
}

interface ArchiveSection {
  key: string
  title: string
  rows: ArchiveRow[]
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

watch([seriesOptions, allTags], ([series, tags]) => {
  if (!postsData.value) return
  const currentSeries = availableSelections(activeSeries.value, series)
  const currentTags = availableSelections(activeTags.value, tags)
  if (currentSeries.length !== activeSeries.value.length) activeSeries.value = currentSeries
  if (currentTags.length !== activeTags.value.length) activeTags.value = currentTags
}, { immediate: true })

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
        rows: [],
      }
      map.set(key, section)
    }
    section.rows.push(row)
  }

  // 组内按篇目序号升序，读起来和目录一致；没有序号的（独立文章）保持时间倒序
  for (const section of map.values()) {
    section.rows.sort((a, b) => (a.position?.index ?? 0) - (b.position?.index ?? 0))
  }

  return seriesOptions.value.flatMap(({ value }) => {
    const section = map.get(value)
    return section ? [section] : []
  })
})

// 排序页列出全部系列，包含首页因筛选或跨系列去重而未显示的分组。
const directory = computed(() => seriesOptions.value
  .filter(item => item.value !== UNSECTIONED_KEY)
  .map(item => ({ key: item.value, title: item.label, count: item.count })))
const movableSeries = computed(() => ordering.value
  ? directory.value
  : sections.value.filter(({ key }) => key !== UNSECTIONED_KEY))
const seriesMoves = [{ offset: -1, label: '上移' }, { offset: 1, label: '下移' }] as const
const canManageOrder = computed(() => Boolean(adminToken.value) && !orderLoginRequired.value)
const canReorder = computed(() => canManageOrder.value && Boolean(sectionOrder.value) && movableSeries.value.length > 1)
const allSeriesKeys = computed(() => seriesOptions.value.map(({ value }) => value).filter(key => key !== UNSECTIONED_KEY))
const importableOrder = computed(() => {
  if (!canManageOrder.value || sectionOrder.value?.revision !== 0 || !Array.isArray(legacyOrder.value)) return []
  const currentKeys = new Set(allSeriesKeys.value)
  return [...new Set(legacyOrder.value.filter(key => currentKeys.has(key)))]
})

async function saveSeriesOrder(keys: string[]) {
  if (!canManageOrder.value || !sectionOrder.value || savingOrder.value || loadingOrder.value) return false
  savingOrder.value = true
  orderMessage.value = '正在保存系列顺序…'
  try {
    sectionOrder.value = await archiveOrderApi.save({ keys, revision: sectionOrder.value.revision })
    orderMessage.value = '系列顺序已保存'
    return true
  } catch (error) {
    const status = (error as { statusCode?: number })?.statusCode
    if (status === 401) {
      orderLoginRequired.value = true
      orderMessage.value = '登录已过期，请重新登录后调整顺序。'
    } else if (status === 409) {
      await refreshOrder()
      orderMessage.value = orderError.value
        ? '系列顺序已更新，读取最新顺序后可重试。'
        : '已载入最新系列顺序，请重新调整。'
    } else {
      orderMessage.value = '保存系列顺序失败，请重试。'
    }
    return false
  } finally {
    savingOrder.value = false
  }
}

function importSeriesOrder() {
  if (!importableOrder.value.length) return
  void saveSeriesOrder([...new Set([...importableOrder.value, ...allSeriesKeys.value])])
}

function retrySeriesOrder() {
  orderMessage.value = ''
  void refreshOrder()
}

async function moveSeries(index: number, offset: -1 | 1, event: MouseEvent) {
  const source = movableSeries.value[index]
  const target = movableSeries.value[index + offset]
  if (!source || !target) return

  const button = event.currentTarget as HTMLButtonElement
  const restoreFocus = document.activeElement === button
  // 在完整顺序中只交换这两个系列，保留筛选隐藏的系列和历史保存的位置。
  const keys = Array.from(new Set([
    ...(sectionOrder.value?.keys ?? []),
    ...allSeriesKeys.value,
  ]))
  const sourceIndex = keys.indexOf(source.key)
  const targetIndex = keys.indexOf(target.key)
  keys[sourceIndex] = target.key
  keys[targetIndex] = source.key
  if (!(await saveSeriesOrder(keys))) return
  await nextTick()
  if (!button.isConnected) return
  if (restoreFocus && document.activeElement !== button) {
    button.closest('header')?.querySelector('button')?.focus({ preventScroll: true })
    button.focus({ preventScroll: true })
  }
  button.scrollIntoView({ block: 'nearest', behavior: 'instant' })
}

const searchField = ref<HTMLInputElement | null>(null)

function focusSearch(event: KeyboardEvent) {
  if (ordering.value || event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
  if (document.querySelector('dialog[open]') || (event.target as HTMLElement)?.closest('input, textarea, [contenteditable]')) return
  event.preventDefault()
  searchField.value?.focus()
}

onMounted(() => window.addEventListener('keydown', focusSearch))
onUnmounted(() => window.removeEventListener('keydown', focusSearch))

const displayedSections = computed<ArchiveSection[]>(() => {
  if (!query.value) return sections.value
  const rows = searchResults.value.map(archiveRow)
  if (rows.length === 0) return []
  return [{
    key: 'search-results',
    title: '搜索结果',
    rows,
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

function revealResults() {
  const toolbar = document.querySelector('.toolbar')
  if (toolbar && toolbar.getBoundingClientRect().top < 0) toolbar.scrollIntoView({ behavior: 'instant' })
}

function toggleSeries(key: string) {
  revealResults()
  if (selectedSeries.value.has(key)) {
    activeSeries.value = activeSeries.value.filter(value => value !== key)
    return
  }
  activeSeries.value = [...activeSeries.value, key]
  if (collapsedSections.value.has(key)) toggleSection(key)
}

function toggleTag(name: string) {
  revealResults()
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
  return `${allPosts.value.length} 篇`
})

function formatDate(date: string) {
  const d = new Date(date)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}.${m}.${day}`
}
</script>

<template>
  <div :class="ordering ? 'reader-column py-8' : 'archive-wide pb-20'">
    <header v-if="ordering" class="border-b border-[var(--reader-line)] pb-5">
      <nav class="mb-6 flex justify-between text-sm text-[var(--reader-accent)]">
        <NuxtLink to="/admin">← 返回后台</NuxtLink>
        <NuxtLink to="/">查看首页 →</NuxtLink>
      </nav>
      <h1 class="reader-display text-2xl font-bold">系列与文章排序</h1>
      <p class="mt-2 text-sm leading-6 text-[var(--reader-muted)]">
        用上下箭头调整首页系列顺序，移动后自动保存。点击「文章排序」可调整该系列内的篇目，确认后保存。
      </p>
    </header>
    <header v-else class="masthead">
      <h1 class="reader-display flex items-center gap-3 text-3xl font-bold tracking-widest sm:text-4xl">
        <img src="/favicon.svg" alt="" class="size-8 sm:size-10">
        {{ config.public.siteName }}
      </h1>
      <p class="my-3 text-sm tracking-wide text-[var(--reader-muted)]">
        <template v-if="!error">{{ allPosts.length }} 篇文章　·　{{ allSeriesKeys.length }} 个系列</template>
        <template v-else>{{ config.public.siteDescription }}</template>
      </p>
      <label class="archive-search flex items-center gap-2 rounded-lg border border-[var(--reader-line)] px-3 text-[var(--reader-muted)]">
        <svg aria-hidden="true" class="size-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
        </svg>
        <input
          ref="searchField"
          v-model="searchQuery"
          type="search"
          aria-label="搜索文章"
          placeholder="搜索文章、章节或技术问题"
          class="min-h-10 min-w-0 flex-1 rounded-sm bg-transparent text-base text-[var(--reader-ink)] placeholder:text-[var(--reader-muted)]"
        />
        <kbd v-if="!query" aria-hidden="true" class="hidden rounded border border-[var(--reader-line)] px-1.5 text-xs sm:block">/</kbd>
      </label>
    </header>

    <div :class="!ordering && 'archive-layout'">
      <ArchiveDirectory
        v-if="!ordering && seriesOptions.length"
        :options="seriesOptions"
        :selected="activeSeries"
        :total="allPosts.length"
        @toggle="toggleSeries"
        @clear="revealResults(); activeSeries = []"
      />
      <section aria-label="文章" class="min-w-0 lg:col-start-2">
        <div v-if="!ordering" class="toolbar flex flex-wrap items-center gap-2">
          <h2 class="mr-auto flex items-baseline gap-2 font-semibold">
            {{ query ? '搜索结果' : '文章目录' }}
            <span role="status" class="text-xs font-normal tabular-nums text-[var(--reader-muted)]">
              {{ error && !query ? '' : statusText }}
            </span>
          </h2>
          <NuxtLink v-if="canManageOrder" to="/admin/order"
            class="rounded-md border border-[var(--reader-line)] px-2.5 py-1.5 text-sm text-[var(--reader-accent)] hover:underline"
          >系列与文章排序</NuxtLink>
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
          <button
            v-if="!query && sections.length > 1"
            type="button"
            class="flex min-h-8 shrink-0 items-center rounded-md border border-[var(--reader-line)] px-2.5 text-sm text-[var(--reader-muted)] transition-colors hover:text-[var(--reader-ink)]"
            :title="allCollapsed ? '展开所有分组' : '折叠所有分组'"
            @click="toggleAllSections"
          >
            {{ allCollapsed ? '全部展开' : '全部折叠' }}
          </button>
          <fieldset class="flex shrink-0 gap-0.5 rounded-md border border-[var(--reader-line)] p-0.5">
            <legend class="sr-only">显示方式</legend>
            <button
              v-for="option in viewOptions"
              :key="option.value"
              type="button"
              class="view-toggle grid size-7 place-items-center rounded transition-colors"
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

        <div v-if="orderMessage || (canManageOrder && orderError) || importableOrder.length" class="mt-2 flex flex-wrap items-center gap-2 text-sm text-[var(--reader-muted)]">
          <p v-if="orderMessage || (canManageOrder && orderError)" role="status">
            {{ orderMessage || '无法读取服务器上的系列顺序。' }}
          </p>
          <NuxtLink v-if="orderLoginRequired" :to="{ path: '/admin/login', query: { returnTo: ordering ? '/admin/order' : '/' } }" class="underline">重新登录</NuxtLink>
          <button v-if="canManageOrder && orderError" type="button" class="underline" :disabled="loadingOrder" @click="retrySeriesOrder">
            重新读取
          </button>
          <button v-if="importableOrder.length" type="button" class="underline" :disabled="savingOrder || loadingOrder" @click="importSeriesOrder">
            将此浏览器的旧排序保存到全站
          </button>
        </div>

        <template v-if="ordering">
          <p v-if="error" class="py-6">无法读取系列。<button class="underline" @click="refreshPosts()">重试</button></p>
          <p v-else-if="!directory.length" class="py-6">暂无已发布且收录的系列</p>
          <ol v-else class="divide-y divide-[var(--reader-line)]">
            <li v-for="(section, index) in directory" :key="section.key"
              class="flex flex-wrap items-center gap-3 py-4">
              <span class="w-6 text-sm tabular-nums text-[var(--reader-accent)]">{{ index + 1 }}</span>
              <div class="min-w-0 basis-[calc(100%-2.25rem)] break-words sm:flex-1">
                <h2 class="font-medium">{{ section.title }}</h2>
                <p class="mt-1 text-xs text-[var(--reader-muted)]">{{ section.count }} 篇</p>
              </div>
              <button class="ml-auto rounded-md border border-[var(--reader-line)] px-3 py-2 text-sm hover:bg-[var(--reader-surface)]"
                :disabled="!canManageOrder" :aria-label="`调整「${section.title}」的文章顺序`"
                @click="editingSeries = section.title">文章排序</button>
              <button v-for="{ offset, label } in seriesMoves" :key="offset"
                class="size-10 rounded-md border border-[var(--reader-line)] text-lg hover:bg-[var(--reader-surface)] disabled:opacity-30"
                :aria-label="`${label} ${section.title}`" :title="label"
                :disabled="!canReorder || savingOrder || loadingOrder || !directory[index + offset]"
                @click="moveSeries(index, offset, $event)">{{ offset === -1 ? '↑' : '↓' }}</button>
            </li>
          </ol>
        </template>
        <div v-if="!ordering && allTags.length" id="archive-tag-filters" :hidden="!tagFiltersOpen">
          <ArchiveFilters
            v-if="tagFiltersOpen"
            :options="allTags"
            :selected="activeTags"
            @toggle="toggleTag"
            @clear="activeTags = []"
          />
        </div>

        <div v-if="!ordering && selectedFilters.length" aria-label="已选筛选" role="group" class="mt-2 flex flex-wrap gap-1.5">
          <button class="text-sm text-[var(--reader-accent)]" @click="activeSeries = []; activeTags = []">清空筛选</button>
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

        <div v-if="!ordering && displayedSections.length" class="mt-2 space-y-4">
          <section v-for="(section, index) in displayedSections" :key="section.key" class="archive-section">
            <header v-if="!query" class="archive-section-head flex items-center gap-2 py-3 text-[var(--reader-accent)]">
              <button
                type="button"
                class="group/head flex flex-1 min-h-6 min-w-0 max-w-full items-start gap-1.5 py-0.5 text-left"
                :aria-label="`${section.title}，${section.rows.length} 篇`"
                :aria-expanded="!collapsedSections.has(section.key)"
                :aria-controls="`section-${section.key}`"
                @click="toggleSection(section.key)"
              >
                <svg
                  aria-hidden="true"
                  class="archive-section-chevron mt-1 h-4 w-4 shrink-0 text-[var(--reader-muted)]"
                  :class="collapsedSections.has(section.key) && 'is-collapsed'"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                >
                  <path d="m4 6 4 4 4-4" />
                </svg>
                <span class="reader-display min-w-0 break-words text-lg font-bold leading-snug transition-colors group-hover/head:text-[var(--reader-accent)]">
                  {{ section.title }}
                </span>
              </button>
              <button
                v-if="canManageOrder && section.key !== UNSECTIONED_KEY"
                type="button"
                class="shrink-0 rounded border border-[var(--reader-line)] px-2 py-1 text-xs text-[var(--reader-muted)] hover:text-[var(--reader-accent)]"
                :aria-label="`调整「${section.title}」的文章顺序`"
                @click="editingSeries = section.title"
              >文章排序</button>
              <div
                class="archive-section-meta grid shrink-0 items-center"
                :class="canReorder && index < movableSeries.length && 'can-reorder'"
              >
                <span aria-hidden="true" class="archive-section-count whitespace-nowrap text-xs tabular-nums text-[var(--reader-muted)]">
                  {{ section.rows.length }} 篇
                </span>
                <div v-if="canReorder && index < movableSeries.length" class="archive-section-actions flex items-center gap-0.5 rounded-md border border-[var(--reader-line)] bg-[var(--reader-surface)] px-0.5">
                  <button
                    v-for="{ offset, label } in seriesMoves"
                    :key="offset"
                    type="button"
                    class="archive-series-move grid size-6 place-items-center rounded text-[var(--reader-muted)] transition-colors"
                    :aria-label="`${label} ${section.title}`"
                    :aria-disabled="savingOrder || loadingOrder || !movableSeries[index + offset]"
                    :title="label"
                    @click="moveSeries(index, offset, $event)"
                  >
                    <svg aria-hidden="true" class="size-3.5" :class="offset === 1 && 'rotate-180'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M8 13V3m-4 4 4-4 4 4" />
                    </svg>
                  </button>
                </div>
              </div>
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

              <ArchiveArticleList
                v-else
                :rows="section.rows"
                :show-series-number="showSeriesNumber"
                :active-tags="activeTags"
                @toggle-tag="toggleTag"
              />
            </div>
          </section>
        </div>

        <p v-else-if="!ordering && !searching && !searchFailed" class="border-b border-[var(--reader-line)] py-16 text-center text-sm text-[var(--reader-muted)]">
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
    </div>
    <SeriesPostOrderDialog
      v-if="editingSeries"
      :series="editingSeries"
      @close="editingSeries = ''"
      @saved="onPostOrderSaved"
    />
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
  max-width: 84rem;
  margin: auto;
  padding-inline: clamp(1rem, 4vw, 2.5rem);
}
.masthead {
  position: relative;
  isolation: isolate;
  padding: 2rem 0 1.5rem;
  border-bottom: 1px solid var(--reader-line);
}
.masthead::before {
  content: '';
  position: absolute;
  inset: 0 0 0 auto;
  width: 76%;
  background: url('/images/archive.webp') right bottom / contain no-repeat;
  z-index: -1;
  mask-image: linear-gradient(to right, transparent, black 22%, black 93%, transparent);
}
:global(.dark .masthead::before) { filter: invert(.82) hue-rotate(180deg); }
.archive-search {
  width: min(100%, 24rem);
  background: color-mix(in srgb, var(--reader-paper) 65%, var(--reader-surface));
  box-shadow: 0 2px 6px #40372a08;
}
.toolbar { padding-block: .5rem 1rem; border-bottom: 1px solid var(--reader-line); }
@media (min-width: 1024px) {
  .archive-layout { display: grid; grid-template-columns: 18rem 1fr; gap: 3rem; margin-top: 1.5rem; }
}
@media (max-width: 760px) {
  .masthead { padding-block: 1.5rem 1rem; }
  .masthead::before { bottom: 3.8rem; width: 55%; background-size: auto 95%; background-position: 71% bottom; }
  .toolbar { gap: .4rem; padding-block: .45rem; }
  .toolbar button { font-size: .8125rem; padding-inline: .3rem; }
  .toolbar h2 { font-size: .875rem; gap: .25rem; }
}

.archive-cards {
  /* 19rem 让 1440 宽排 4 列、1920 宽排 5 列；再宽也不至于碎成 7 列以上 */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr));
  grid-auto-rows: 1fr;
}

/* 折叠箭头：展开朝下，收起朝右 */
.archive-section-chevron {
  transition: transform 0.16s ease;
}

.archive-section-chevron.is-collapsed {
  transform: rotate(-90deg);
}

.archive-section-meta > * {
  grid-area: 1 / 1;
}

.archive-series-move[aria-disabled='true'] {
  opacity: 0.4;
}

.archive-series-move[aria-disabled='false']:is(:hover, :focus-visible) {
  background: var(--reader-paper);
  color: var(--reader-accent);
}

.can-reorder .archive-section-count { display: none; }
.archive-series-move { @apply size-8; }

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
