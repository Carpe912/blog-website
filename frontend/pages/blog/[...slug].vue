<script setup lang="ts">
import { DEFAULT_TOC_WIDTH } from '~/composables/useToc'
import { articleMemberships } from '~/utils/articleSeries'
import { newConceptLessonAudio } from '~/utils/newConceptEnglish'

definePageMeta({ layout: 'default' })

const route = useRoute()
const config = useRuntimeConfig()
const postsApi = usePostsApi()
const { render } = useRichContent()

const slug = computed(() =>
  Array.isArray(route.params.slug) ? route.params.slug.join('/') : route.params.slug,
)

const { data: post } = await useAsyncData(
  `post-${slug.value}`,
  () => postsApi.getBySlug(slug.value),
)

if (!post.value) {
  throw createError({ statusCode: 404, statusMessage: '文章不存在' })
}

// 上一篇 / 下一篇：不阻塞正文渲染，数据回来后再补
const { data: adjacent } = useLazyAsyncData(
  `adjacent-${slug.value}`,
  () => postsApi.getAdjacentBySlug(slug.value),
)

// 相关文章：要走外部向量模型（偶尔会慢到数秒），同样放到正文之后异步加载
const { data: related } = useLazyAsyncData(
  `related-${slug.value}`,
  () => postsApi.getRelatedBySlug(slug.value),
)

// SEO
useSeoMeta({
  title: `${post.value.title} · ${config.public.siteName}`,
  description: post.value.excerpt ?? post.value.title,
  ogTitle: post.value.title,
  ogDescription: post.value.excerpt ?? '',
})

// 富文本内容预处理（标题 id + 代码块包装）
const renderedContent = computed(() => render(post.value?.content ?? ''))

const formattedDate = computed(() => {
  if (!post.value?.publishedAt && !post.value?.createdAt) return ''
  const d = new Date(post.value.publishedAt || post.value.createdAt)
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
})

const readingTime = computed(() => post.value?.readingTime ?? 1)
const memberships = computed(() => post.value ? articleMemberships(post.value) : [])
const lessonAudio = computed(() => config.public.newConceptAudioAvailable && post.value
  ? newConceptLessonAudio(post.value)
  : undefined)

// ── TOC ────────────────────────────────────────────────────────────────────
const articleRef = ref<HTMLElement | null>(null)
const { headings, activeId } = useToc(renderedContent, articleRef)

// 目录栏当前占宽（折叠时为 0），由 ArticleToc 上报，正文据此让位
const tocWidth = ref(DEFAULT_TOC_WIDTH)
const annotationsSidebarOpen = ref(false)

// ── 代码块复制按钮 ──────────────────────────────────────────────────────────
useCodeCopy(articleRef)

function relatedDate(date: string) {
  return new Date(date).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}
</script>

<template>
  <div
    v-if="post"
    class="article-layout"
    :class="{ 'article-with-toc': headings.length, 'article-with-annotations': annotationsSidebarOpen }"
    :style="{ '--toc-w': `${tocWidth || 44}px` }"
  >
    <div id="article-toc-sidebar" class="article-toc-column" />
    <div class="article-main reader-column pb-20">
      <header class="border-b border-[var(--reader-line)] pb-7 sm:pb-9">
        <div class="flex items-center justify-between gap-3">
          <NuxtLink to="/" class="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-[var(--reader-accent)] hover:underline">
            <span aria-hidden="true">←</span> 全部文章
          </NuxtLink>
          <div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            <PostAssociationButton
              v-if="post.associatedCount"
              :post-id="post.id"
              :count="post.associatedCount"
              :title="post.title"
            />
            <ClientOnly>
              <ArticleAnnotations
                :post-id="post.id"
                :article="articleRef"
                :article-html="renderedContent"
                :return-path="route.path"
                @update:sidebar-open="annotationsSidebarOpen = $event"
              />
            </ClientOnly>
          </div>
        </div>
        <h1 class="reader-display mt-4 text-[clamp(1.5rem,1.125rem+1.75vw,2.125rem)] font-bold leading-[1.23]">
          {{ post.title }}
        </h1>
        <div class="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums text-[var(--reader-muted)]">
          <time :datetime="post.publishedAt || post.createdAt">{{ formattedDate }}</time>
          <span aria-hidden="true">·</span>
          <span>{{ readingTime }} 分钟阅读</span>
        </div>
        <div v-if="memberships.length" role="group" aria-label="文章归属" class="mt-3 space-y-2 text-[13px] leading-relaxed">
          <dl
            v-for="{ series, topic } in memberships"
            :key="JSON.stringify([series, topic])"
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5"
          >
            <template v-if="series">
              <dt class="text-[var(--reader-muted)]">所属系列</dt>
              <dd class="break-words font-medium">{{ series }}</dd>
            </template>
            <template v-if="topic">
              <dt class="text-[var(--reader-muted)]">所属主题</dt>
              <dd class="break-words font-medium">{{ topic }}</dd>
            </template>
          </dl>
        </div>
        <ul
          v-if="post.tags?.length"
          aria-label="文章标签"
          class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[var(--reader-muted)]"
        >
          <li v-for="tag in post.tags" :key="tag.id">#{{ tag.name }}</li>
        </ul>
      </header>

      <ArticleToc
        v-if="headings.length"
        :headings="headings"
        :active-id="activeId"
        @update:width="tocWidth = $event"
      />

      <LessonAudioPlayer v-if="lessonAudio" :key="lessonAudio" :src="lessonAudio" />

      <div class="relative mt-8 sm:mt-10">
        <article ref="articleRef" class="doc-body" v-html="renderedContent" />
        <div id="article-annotation-markers" class="pointer-events-none absolute inset-0" />
      </div>

      <nav
        v-if="adjacent && (adjacent.prev || adjacent.next)"
        aria-label="相邻文章"
        class="mt-16 grid gap-x-8 gap-y-6 border-t border-[var(--reader-line)] pt-6 sm:grid-cols-2"
      >
        <NuxtLink
          v-if="adjacent.prev"
          :to="`/blog/${adjacent.prev.slug}`"
          class="group min-w-0 py-1"
        >
          <p class="text-sm text-[var(--reader-accent)]">← 上一篇</p>
          <p class="mt-2 break-words font-medium leading-snug group-hover:underline">{{ adjacent.prev.title }}</p>
        </NuxtLink>
        <NuxtLink
          v-if="adjacent.next"
          :to="`/blog/${adjacent.next.slug}`"
          class="group min-w-0 py-1 sm:col-start-2 sm:text-right"
        >
          <p class="text-sm text-[var(--reader-accent)]">下一篇 →</p>
          <p class="mt-2 break-words font-medium leading-snug group-hover:underline">{{ adjacent.next.title }}</p>
        </NuxtLink>
      </nav>

      <section v-if="related && related.length" class="mt-12" aria-labelledby="related-heading">
        <h2 id="related-heading" class="reader-display mb-3 text-xl font-bold">相关文章</h2>
        <ul class="divide-y divide-[var(--reader-line)] border-y border-[var(--reader-line)]">
          <li v-for="item in related" :key="item.id">
            <NuxtLink :to="`/blog/${item.slug}`" class="group flex items-baseline justify-between gap-4 py-3.5 text-sm">
              <span class="min-w-0 break-words group-hover:text-[var(--reader-accent)]">{{ item.title }}</span>
              <time :datetime="item.createdAt" class="shrink-0 tabular-nums text-[var(--reader-muted)]">
                {{ relatedDate(item.createdAt) }}
              </time>
            </NuxtLink>
          </li>
        </ul>
      </section>
    </div>
    <div class="article-annotation-column">
      <div id="article-annotation-sidebar" class="article-annotation-sidebar" />
    </div>
  </div>
</template>

<style scoped>
.article-layout {
  --article-left-width: 0px;
  --article-right-width: 0px;
  display: grid;
  grid-template-columns: var(--article-left-width) minmax(0, 1fr) var(--article-right-width);
  min-height: 100dvh;
}

.article-main {
  grid-area: 1 / 2;
}

.article-toc-column,
.article-annotation-column {
  display: none;
  min-width: 0;
  background: color-mix(in srgb, var(--reader-surface) 45%, var(--reader-paper));
}

.article-annotation-sidebar {
  position: sticky;
  top: 0;
  z-index: 1;
}

@media (min-width: 48rem) {
  .article-layout {
    --article-right-width: 44px;
  }

  .article-with-annotations {
    --article-right-width: clamp(17rem, 27vw, 28rem);
  }

  .article-annotation-column {
    display: block;
    grid-area: 1 / 3;
    border-inline-start: 1px solid var(--reader-line);
  }
}

@media (min-width: 1280px) {
  .article-with-toc {
    --article-left-width: min(var(--toc-w), 33vw);
  }

  .article-with-toc.article-with-annotations {
    --article-left-width: min(var(--toc-w), 23vw);
  }

  .article-with-toc .article-toc-column {
    display: block;
    grid-area: 1 / 1;
    border-inline-end: 1px solid var(--reader-line);
  }
}
</style>
