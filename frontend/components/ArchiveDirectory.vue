<script setup lang="ts">
defineProps<{
  options: { value: string; label: string; count: number }[]
  selected: string[]
  total: number
}>()
const emit = defineEmits<{ toggle: [key: string]; clear: [] }>()
const open = ref(false)
</script>

<template>
  <aside class="directory">
    <h2 class="hidden items-center gap-2 px-3 pb-4 text-sm font-semibold lg:flex">
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
        <path d="M4 4v16M9 4v16M14 5l5 15" />
      </svg>
      系列目录
    </h2>
    <button class="flex w-full items-center justify-between py-3 text-sm lg:hidden"
      :aria-expanded="open" aria-controls="series-options" @click="open = !open">
      系列目录{{ selected.length ? ' · 已选 ' + selected.length : '' }}
      <span>{{ open ? '收起 −' : '展开 ＋' }}</span>
    </button>
    <div id="series-options" role="group" aria-label="系列筛选" :class="!open && 'hidden lg:block'">
      <button :aria-pressed="!selected.length" @click="emit('clear')">
        <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h5v5h-5z"/></svg>
        全部系列 <small>{{ total }}</small>
      </button>
      <button v-for="item in options" :key="item.value"
        :aria-pressed="selected.includes(item.value)" @click="emit('toggle', item.value)">
        <svg aria-hidden="true" viewBox="0 0 20 20">
          <path v-if="selected.includes(item.value)" d="M3 10l5 5 9-10"/>
          <path v-else d="M2 5q0-1 1-1h5l2 2h7q1 0 1 1v8q0 1-1 1H3q-1 0-1-1Z"/>
        </svg>
        <span class="min-w-0 break-words">{{ item.label }}</span>
        <small>{{ item.count }}</small>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.directory { border-bottom: 1px solid var(--reader-line); }
#series-options { max-height: 45vh; overflow: auto; }
#series-options button {
  display: flex;
  align-items: baseline;
  gap: .6rem;
  width: 100%;
  padding: .7rem .75rem;
  border-radius: .5rem;
  color: var(--reader-muted);
  font-size: .875rem;
  text-align: left;
}
#series-options svg {
  width: 1rem;
  flex: none;
  transform: translateY(.15rem);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}
small { margin-left: auto; font-variant-numeric: tabular-nums; font-size: .75rem; }
#series-options button:hover { background: var(--reader-surface); color: var(--reader-ink); }
#series-options [aria-pressed=true] {
  background: color-mix(in srgb, var(--reader-accent) 10%, transparent);
  color: var(--reader-accent);
  font-weight: 600;
}
@media (min-width: 1024px) {
  .directory { position: sticky; top: 1rem; align-self: start; border: none; padding-top: .75rem; }
  #series-options { max-height: calc(100dvh - 5.5rem); }
}
</style>
