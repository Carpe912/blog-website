<script setup lang="ts">
import type { SeriesVisibility } from '~/composables/useApi'

definePageMeta({ layout: 'admin', middleware: 'admin', pageTransition: false })
useHead({ title: '系列权限' })

const api = useSeriesVisibilityApi()
const { data: rows, error, refresh } = await useAsyncData('series-visibility', api.list)
const saving = ref('')
const message = ref('')

async function toggle(row: SeriesVisibility) {
  if (saving.value) return
  if (row.restricted && !window.confirm(`解除「${row.series}」的限制？未受其他系列限制的文章将恢复原有可见性。`)) return
  saving.value = row.series
  message.value = ''
  try {
    const result = await api.save(row.series, !row.restricted)
    row.restricted = result.restricted
    message.value = `「${row.series}」${result.restricted ? '已设为仅管理员可见' : '已解除限制'}`
    clearNuxtData('listed-posts')
  } catch {
    message.value = '保存失败，请刷新页面核对权限或重新登录。'
  } finally {
    saving.value = ''
  }
}
</script>

<template>
  <div class="max-w-4xl">
    <h1 class="text-[1.35rem] font-semibold">系列权限</h1>
    <p class="mt-2 text-sm leading-6 text-slate-600 dark:text-ink-300">
      开启后，只有登录的管理员能查看该系列及其文章。文章属于多个系列时，只要其中一个受限，访客就无法查看。
      设置按系列名称生效，包含以后加入的文章。变更系列名称时请重新检查权限。
    </p>
    <p role="status" class="my-4 min-h-5 text-sm">{{ message }}</p>
    <p v-if="error">无法读取权限，请检查登录状态。<button class="underline" @click="refresh()">重试</button></p>
    <template v-else>
      <div class="flex justify-between text-xs text-slate-500 dark:text-ink-300">
        <span>系列名称 · 文章数（含草稿）</span><span>仅管理员可见</span>
      </div>
      <ul class="mt-3 divide-y divide-slate-200 border-y border-slate-200 dark:divide-ink-700 dark:border-ink-700">
        <li v-for="row in rows" :key="row.series" class="flex items-center gap-4 py-4 text-sm">
          <span class="min-w-0 break-words">{{ row.series }} <span class="ml-2 text-xs opacity-70">{{ row.count }} 篇</span></span>
          <button role="switch" :aria-checked="row.restricted" :aria-label="`${row.series} 仅管理员可见`"
            :disabled="!!saving" class="ml-auto w-11 shrink-0 rounded-full p-1 transition-colors disabled:opacity-60"
            :class="row.restricted ? 'bg-emerald-700' : 'bg-slate-400 dark:bg-ink-500'" @click="toggle(row)">
            <span class="block size-4 rounded-full bg-white shadow transition-transform" :class="row.restricted && 'translate-x-5'" />
          </button>
        </li>
      </ul>
      <p v-if="!rows?.length" class="py-6 text-sm">暂无系列</p>
    </template>
  </div>
</template>
