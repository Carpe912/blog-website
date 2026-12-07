<script setup lang="ts">
defineProps<{ src: string }>()

const failed = ref(false)
</script>

<template>
  <figure class="mt-5 rounded-lg border border-[var(--reader-line)] bg-[var(--reader-surface)] px-3 py-2.5 sm:px-4">
    <figcaption class="mb-1.5 flex items-center gap-2 text-sm font-medium">
      <svg aria-hidden="true" class="size-4 shrink-0 text-[var(--reader-accent)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v6H5a2 2 0 0 1-2-2Zm18 0h-4v6h2a2 2 0 0 0 2-2Z" />
      </svg>
      课文朗读 <span class="text-xs font-normal text-[var(--reader-muted)]">美音</span>
    </figcaption>
    <audio class="block h-10 w-full [color-scheme:light_dark]" :src="src" controls preload="none" aria-label="课文朗读（美音）" @error="failed = true" />
    <p v-if="failed" role="status" class="mt-2 text-sm text-[var(--reader-muted)]">音频暂时无法播放，请刷新后重试。</p>
  </figure>
</template>
