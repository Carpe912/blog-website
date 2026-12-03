<script setup lang="ts">
import { useId } from 'vue'
import type { ArchivePost, ArticlePosition } from '~/utils/articleSeries'

interface ArchiveRow {
  post: ArchivePost
  position?: ArticlePosition
  topic?: ArticlePosition
}

const props = defineProps<{
  rows: ArchiveRow[]
  groupTopics: boolean
  showSeriesNumber: boolean
  activeTags: string[]
}>()

const emit = defineEmits<{ toggleTag: [name: string] }>()
const expandedTopics = ref(new Set<string>())
const listId = useId()

const topicGroups = computed(() => {
  const groups = new Map<string, ArchiveRow[]>()
  for (const row of props.rows) {
    const key = props.groupTopics && row.topic ? row.topic.groupKey : `article:${row.post.id}`
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
})

const listRows = computed(() => Array.from(topicGroups.value, ([key, rows]) => {
  const expanded = expandedTopics.value.has(key)
  const controls = rows.slice(1).map(row => `${listId}-${row.post.id}`).join(' ')
  return rows.map((row, index) => ({
    row,
    id: index === 0 ? undefined : `${listId}-${row.post.id}`,
    disclosure: index === 0 && controls ? { key, expanded, count: rows.length, controls } : undefined,
    collapsed: index === 0 && rows.length > 1 && !expanded,
    visible: index === 0 || expanded,
    showTopic: index === 0,
  }))
}).flat())

function toggleTopic(key: string) {
  if (expandedTopics.value.has(key)) expandedTopics.value.delete(key)
  else expandedTopics.value.add(key)
}

function formatSeriesPosition({ index, total }: ArticlePosition) {
  return `${String(index).padStart(2, '0')}/${String(total).padStart(2, '0')}`
}
</script>

<template>
  <ul class="archive-list">
    <li
      v-for="{ row, id, disclosure, collapsed, visible, showTopic } in listRows"
      v-show="visible"
      :key="row.post.id"
      :id="id"
      class="archive-row group relative flex items-baseline gap-2 border-b border-[var(--reader-line)] px-2 py-3 sm:gap-3 sm:px-2.5"
      :class="collapsed && 'archive-topic-stack'"
      @click="collapsed && disclosure && toggleTopic(disclosure.key)"
    >
      <span v-if="row.position && showSeriesNumber" class="w-[7ch] shrink-0 whitespace-nowrap text-xs tabular-nums text-[var(--reader-muted)]">
        <span aria-hidden="true">{{ formatSeriesPosition(row.position) }}</span>
        <span class="sr-only">系列第 {{ row.position.index }} 篇，共 {{ row.position.total }} 篇</span>
      </span>
      <div class="min-w-0 flex-1">
        <div class="break-words leading-snug">
          <span v-if="collapsed" class="reader-display text-[15px] font-semibold">
            {{ row.post.title }}
          </span>
          <NuxtLink
            v-else
            :to="`/blog/${row.post.slug}`"
            class="reader-display text-[15px] font-semibold transition-colors after:absolute after:inset-0 after:content-[''] group-hover:text-[var(--reader-accent)]"
          >
            {{ row.post.title }}
          </NuxtLink>
          <span v-if="row.post.tags?.length" role="group" aria-label="文章标签" class="reader-display">
            <template v-for="tag in row.post.tags" :key="tag.id">
              <span v-if="collapsed" class="ml-2 inline-block max-w-[calc(100%_-_0.5rem)] break-words align-baseline text-xs text-[var(--reader-muted)]">
                #{{ tag.name }}
              </span>
              <button
                v-else
                type="button"
                class="relative z-10 ml-2 inline-block max-w-[calc(100%_-_0.5rem)] break-words align-baseline text-xs transition-colors hover:text-[var(--reader-accent)]"
                :class="activeTags.includes(tag.name) ? 'font-medium text-[var(--reader-accent)]' : 'text-[var(--reader-muted)]'"
                :aria-pressed="activeTags.includes(tag.name)"
                @click="emit('toggleTag', tag.name)"
              >
                #{{ tag.name }}
              </button>
            </template>
          </span>
        </div>
        <span v-if="row.position && !showSeriesNumber" class="mt-1 block break-words text-xs tabular-nums text-[var(--reader-muted)]">
          {{ row.position.title }} · <span class="whitespace-nowrap">{{ formatSeriesPosition(row.position) }}</span>
        </span>
        <PostAssociationButton
          v-if="!collapsed && row.post.associatedCount"
          :post-id="row.post.id"
          :count="row.post.associatedCount"
          :title="row.post.title"
          class="mr-3"
        />
        <NuxtLink
          v-if="!collapsed && row.post.matchedHeading"
          :to="{ path: `/blog/${row.post.slug}`, hash: `#${row.post.matchedHeading.id}` }"
          class="relative z-10 mt-1 inline-block max-w-full break-words text-sm text-[var(--reader-accent)] hover:underline"
        >
          命中章节 · {{ row.post.matchedHeading.text }}
        </NuxtLink>
      </div>
      <button
        v-if="row.topic && disclosure"
        type="button"
        class="archive-topic-toggle archive-topic-width relative z-10 flex min-h-7 shrink-0 items-center gap-2 rounded-sm text-right text-xs leading-snug text-[var(--reader-muted)] transition-colors hover:text-[var(--reader-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--reader-accent)]"
        :aria-expanded="disclosure.expanded"
        :aria-controls="disclosure.controls"
        :aria-label="`${disclosure.expanded ? '收起' : '展开'}专题 ${row.topic.title}，${disclosure.count} 篇文章`"
        @click.stop="toggleTopic(disclosure.key)"
      >
        <span class="min-w-0 break-words">
          <span class="reader-display">{{ row.topic.title }}</span>
          <span class="ml-1 whitespace-nowrap tabular-nums">{{ disclosure.count }} 篇</span>
        </span>
        <span class="flex shrink-0 items-center gap-0.5 whitespace-nowrap font-medium text-[var(--reader-accent)]">
          {{ disclosure.expanded ? '收起' : '展开' }}
          <svg
            aria-hidden="true"
            class="size-3 shrink-0 motion-safe:transition-transform"
            :class="disclosure.expanded && 'rotate-180'"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          >
            <path d="m4 6 4 4 4-4" />
          </svg>
        </span>
      </button>
      <small v-else-if="row.topic && showTopic" class="archive-topic-width reader-display shrink-0 break-words text-right text-xs leading-snug text-[var(--reader-muted)]">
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

.archive-topic-stack {
  --archive-stack-edge: color-mix(in srgb, var(--reader-line) 72%, var(--reader-accent));
  margin-block: 4px 14px;
  border-bottom-color: var(--archive-stack-edge);
  border-radius: 6px;
  background: var(--reader-surface);
  box-shadow: inset 0 0 0 1px var(--archive-stack-edge);
  cursor: pointer;
}

.archive-topic-stack::before,
.archive-topic-stack::after {
  position: absolute;
  inset-inline: 8px;
  top: 100%;
  height: 6px;
  border: 1px solid var(--archive-stack-edge);
  border-top: 0;
  border-radius: 0 0 4px 4px;
  background: var(--reader-surface);
  pointer-events: none;
  content: '';
}

.archive-topic-stack::after {
  inset-inline: 16px;
  top: calc(100% + 6px);
}

@media (pointer: coarse) {
  .archive-topic-toggle {
    min-height: 44px;
  }
}
</style>
