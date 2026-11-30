import type { ArchivePost } from '~/utils/articleSeries'

function getBaseUrl() {
  // useRuntimeConfig 在 composable 中可用
  try {
    return useRuntimeConfig().public.apiBase as string
  } catch {
    return 'http://localhost:3001/api'
  }
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await $fetch<any>(`${getBaseUrl()}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })
  // DELETE 接口返回 204 No Content，res 为空
  if (!res || typeof res !== 'object') return res as T
  return ('data' in res ? res.data : res) as T
}

// ---- Posts ----
export const usePostsApi = () => ({
  list: (params?: Record<string, any>) =>
    apiFetch<any>('/posts?' + new URLSearchParams(params).toString()),
  get: (id: number) => apiFetch<any>(`/posts/${id}`),
  search: async (q: string, limit: number, page: number, postIds?: number[]) => {
    const params = new URLSearchParams({ q, limit: String(limit), page: String(page) })
    if (postIds) params.set('postIds', postIds.join(','))
    const res = await apiFetch<{ data: ArchivePost[]; meta: { total: number } }>(`/posts/search?${params}`)
    return { posts: res.data, total: res.meta.total }
  },
  getBySlug: (slug: string) => apiFetch<any>(`/posts/slug/${slug}`),
  getAdjacentBySlug: (slug: string) =>
    apiFetch<{ prev: { title: string; slug: string } | null; next: { title: string; slug: string } | null }>(
      `/posts/slug/${slug}/adjacent`
    ),
  getRelatedBySlug: (slug: string) =>
    apiFetch<Array<{ id: number; title: string; slug: string; excerpt?: string; createdAt: string; tags: any[] }>>(
      `/posts/slug/${slug}/related`
    ),
  create: (data: any) => apiFetch<any>('/posts', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) =>
    apiFetch<any>(`/posts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id: number) => apiFetch<void>(`/posts/${id}`, { method: 'DELETE' }),
})

// ---- Tags ----
export const useTagsApi = () => ({
  list: () => apiFetch<any[]>('/tags'),
  get: (id: number) => apiFetch<any>(`/tags/${id}`),
  create: (data: any) => apiFetch<any>('/tags', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: any) =>
    apiFetch<any>(`/tags/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id: number) => apiFetch<void>(`/tags/${id}`, { method: 'DELETE' }),
})
