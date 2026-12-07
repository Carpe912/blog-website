<script setup lang="ts">
import type { ArchivePost, ArticlePosition } from '~/utils/articleSeries'

interface ArchiveRow {
  post: ArchivePost
  position?: ArticlePosition
  topic?: ArticlePosition
}

defineProps<{
  rows: ArchiveRow[]
  showSeriesNumber: boolean
  activeTags: string[]
}>()

const emit = defineEmits<{ toggleTag: [name: string] }>()

function formatSeriesPosition({ index, total }: ArticlePosition) {
  return `${String(index).padStart(2, '0')}/${String(total).padStart(2, '0')}`
}
</script>

<template>
  <ul class="archive-list">
    <li
      v-for="row in rows"
      :key="row.post.id"
      class="archive-row group relative flex items-baseline gap-2 border-b border-[var(--reader-line)] px-2 py-3 sm:gap-3 sm:px-2.5"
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
          <span v-if="row.post.tags?.length" role="group" aria-label="文章标签" class="reader-display">
            <button
              v-for="tag in row.post.tags"
              :key="tag.id"
              type="button"
              class="relative z-10 ml-2 inline-block max-w-[calc(100%_-_0.5rem)] break-words align-baseline text-xs transition-colors hover:text-[var(--reader-accent)]"
              :class="activeTags.includes(tag.name) ? 'font-medium text-[var(--reader-ink)]' : 'text-[var(--reader-muted)]'"
              :aria-pressed="activeTags.includes(tag.name)"
              @click="emit('toggleTag', tag.name)"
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
      </div>
      <small v-if="row.topic" class="archive-topic-width reader-display shrink-0 break-words text-right text-xs leading-snug text-[var(--reader-muted)]">
        {{ row.topic.title }}
      </small>
    </li>
  </ul>
</template>

<style scoped>
.archive-list {
  border-top: 1px solid var(--reader-line);
}

.archive-topic-width {
  max-width: min(46%, 17rem);
}
</style>
