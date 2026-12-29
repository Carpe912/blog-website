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
      class="archive-row group relative flex items-baseline gap-2 border-b border-[var(--reader-line)] py-4 sm:gap-4"
    >
      <span v-if="row.position && showSeriesNumber" class="reader-display shrink-0 text-lg font-bold tabular-nums text-[var(--reader-accent)]">
        <span aria-hidden="true">{{ String(row.position.index).padStart(2, '0') }}</span>
        <span class="sr-only">系列第 {{ row.position.index }} 篇，共 {{ row.position.total }} 篇</span>
      </span>
      <div class="min-w-0 flex-1">
        <div class="break-words leading-snug">
          <NuxtLink
            :to="`/blog/${row.post.slug}`"
            class="reader-display text-base font-bold sm:text-[17px] transition-colors after:absolute after:inset-0 after:content-[''] group-hover:text-[var(--reader-accent)]"
          >
            {{ row.post.title }}
          </NuxtLink>
          <span v-if="row.post.tags?.length" role="group" aria-label="文章标签" class="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            <button
              v-for="tag in row.post.tags"
              :key="tag.id"
              type="button"
              class="relative z-10 inline-block max-w-full break-words align-baseline text-xs transition-colors hover:text-[var(--reader-accent)]"
              :class="activeTags.includes(tag.name) ? 'font-medium text-[var(--reader-ink)]' : 'text-[var(--reader-muted)]'"
              :aria-pressed="activeTags.includes(tag.name)"
              @click="emit('toggleTag', tag.name)"
            >
              #{{ tag.name }}
            </button>
          </span>
        </div>
        <span v-if="row.position && !showSeriesNumber" class="mt-1 inline break-words text-xs tabular-nums text-[var(--reader-muted)]">
          {{ row.position.title }} · <span class="whitespace-nowrap">{{ formatSeriesPosition(row.position) }}</span>
        </span>
        <small v-if="row.topic" class="mt-1 block sm:hidden text-xs text-[var(--reader-muted)]">{{ row.topic.title }}</small>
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
      <small v-if="row.topic" class="hidden max-w-[25%] break-words text-right text-xs text-[var(--reader-muted)] sm:block">
        {{ row.topic.title }}
      </small>
    </li>
  </ul>
</template>

<style scoped>
.archive-list {
  border-top: 1px solid var(--reader-line);
}
</style>
