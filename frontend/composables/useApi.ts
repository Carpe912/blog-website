import type { ArchivePost, SeriesPostOrder } from '~/utils/articleSeries'
import type { AnnotationAnchor, ArticleAnnotation } from '~/utils/annotationAnchors'

export interface AssociatedPost {
  id: number
  title: string
  slug: string
  listed: boolean
}

export interface PostAssociationOption {
  id: number
  title: string
  slug: string
  series?: string | null
  published: boolean
}

export interface ArchiveSeriesOrder {
  keys: string[]
  revision: number
}

function adminHeaders(token?: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

function getBaseUrl() {
  // useRuntimeConfig 在 composable 中可用
  try {
    const { apiBase, legacySiteUrl, siteUrl } = useRuntimeConfig().public
    // 正式域名和旧 IP 入口都由同一台服务器代理 /api。
    if (import.meta.client && location.origin === legacySiteUrl && apiBase === `${siteUrl.replace(/\/$/, '')}/api`) {
      return '/api'
    }
    return apiBase
  } catch {
    return 'http://localhost:3001/api'
  }
}

async function apiFetch<T>(path: string, options: RequestInit = {}, baseURL = getBaseUrl()): Promise<T> {
  const res = await $fetch<any>(`${baseURL}${path}`, {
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

export function useAdminAuthApi() {
  const baseURL = getBaseUrl()
  return {
    login: (password: string) => apiFetch<{ token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }, baseURL),
  }
}

// 在 setup 中捕获会话，SSR 首屏和客户端翻页使用相同的身份。
function useReaderRequest(token?: () => string | null | undefined) {
  const session = useCookie<string | null>('admin_token')
  const baseURL = getBaseUrl()
  return <T>(path: string, options: RequestInit = {}) =>
    apiFetch<T>(path, { ...options, headers: adminHeaders(token ? token() : session.value) }, baseURL)
}

export interface SeriesVisibility {
  series: string
  count: number
  restricted: boolean
}

export function useSeriesVisibilityApi() {
  const request = useReaderRequest()
  return {
    list: () => request<SeriesVisibility[]>('/series-visibility'),
    save: (series: string, restricted: boolean) =>
      request<Pick<SeriesVisibility, 'series' | 'restricted'>>('/series-visibility', {
        method: 'PUT', body: JSON.stringify({ series, restricted }),
      }),
  }
}

// ---- Posts ----
export const usePostsApi = (token?: () => string | null | undefined) => {
  const request = useReaderRequest(token)
  return {
    list: (params?: Record<string, any>) =>
      request<any>('/posts?' + new URLSearchParams(params).toString()),
    get: (id: number) => request<any>(`/posts/${id}`),
    search: async (q: string, limit: number, page: number, postIds?: number[], listedOnly = false) => {
      const params = new URLSearchParams({ q, limit: String(limit), page: String(page) })
      if (postIds) params.set('postIds', postIds.join(','))
      if (listedOnly) params.set('listed', 'true')
      const res = await request<{ data: ArchivePost[]; meta: { total: number } }>(`/posts/search?${params}`)
      return { posts: res.data, total: res.meta.total }
    },
    getBySlug: (slug: string) => request<any>(`/posts/slug/${slug}`),
    getAdjacentBySlug: (slug: string) =>
      request<{ prev: { title: string; slug: string } | null; next: { title: string; slug: string } | null }>(
        `/posts/slug/${slug}/adjacent`
      ),
    getRelatedBySlug: (slug: string) =>
      request<Array<{ id: number; title: string; slug: string; excerpt?: string; createdAt: string; tags: any[] }>>(
        `/posts/slug/${slug}/related`
      ),
    create: (data: unknown) => request<any>('/posts', {
      method: 'POST', body: JSON.stringify(data),
    }),
    update: (id: number, data: unknown) =>
      request<any>(`/posts/${id}`, {
        method: 'PATCH', body: JSON.stringify(data),
      }),
    remove: (id: number) => request<void>(`/posts/${id}`, { method: 'DELETE' }),
  }
}

export function useSeriesPostOrderApi(token: () => string | null | undefined) {
  const baseURL = getBaseUrl()
  const path = '/posts/series-post-order'
  return {
    get: (series: string) => apiFetch<SeriesPostOrder & {
      articles: { id: number; title: string; topic: string }[]
    }>(path + '?' + new URLSearchParams({ series }), { headers: adminHeaders(token()) }, baseURL),
    save: (order: SeriesPostOrder) => apiFetch<SeriesPostOrder>(path, {
      method: 'PUT', body: JSON.stringify(order), headers: adminHeaders(token()),
    }, baseURL),
  }
}

export function useArchiveSeriesOrderApi(token: () => string | null | undefined) {
  const baseURL = getBaseUrl()
  const path = '/posts/archive-series-order'
  return {
    get: () => apiFetch<ArchiveSeriesOrder>(path, { headers: adminHeaders(token()) }, baseURL),
    save: (order: ArchiveSeriesOrder) => apiFetch<ArchiveSeriesOrder>(path, {
      method: 'PUT',
      body: JSON.stringify(order),
      headers: adminHeaders(token()),
    }, baseURL),
  }
}

// ---- Tags ----
export const useTagsApi = () => {
  const request = useReaderRequest()
  return {
    list: () => request<any[]>('/tags'),
    get: (id: number) => request<any>(`/tags/${id}`),
    create: (data: any) => request<any>('/tags', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) =>
      request<any>(`/tags/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id: number) => request<void>(`/tags/${id}`, { method: 'DELETE' }),
  }
}

export function usePostAssociationsApi(token?: () => string | null | undefined) {
  const adminRequest = useReaderRequest(token)
  return {
    list: (id: number) => adminRequest<AssociatedPost[]>(`/posts/${id}/associations`),
    options: () => adminRequest<PostAssociationOption[]>('/posts/association-options'),
    settings: (id: number) =>
      adminRequest<{ listed: boolean; articles: PostAssociationOption[] }>(`/posts/${id}/association-settings`),
  }
}

export function usePostAnnotationsApi(token: () => string | null | undefined) {
  const baseURL = getBaseUrl()
  const request = <T>(postId: number, path: string, options?: RequestInit) =>
    apiFetch<T>(`/posts/${postId}/annotations${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token() ?? ''}` },
    }, baseURL)

  return {
    list: (postId: number) => request<ArticleAnnotation[]>(postId, ''),
    create: (postId: number, annotation: AnnotationAnchor & { id: string; content: string }) =>
      request<ArticleAnnotation>(postId, '', { method: 'POST', body: JSON.stringify(annotation) }),
    update: (postId: number, id: string, content: string, revision: number) =>
      request<ArticleAnnotation>(postId, `/${id}`, { method: 'PATCH', body: JSON.stringify({ content, revision }) }),
    remove: (postId: number, id: string, revision: number) =>
      request<void>(postId, `/${id}?revision=${revision}`, { method: 'DELETE' }),
  }
}
