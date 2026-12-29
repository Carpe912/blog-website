import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NEW_CONCEPT_LESSON_COUNT, lessonAudioFilename } from './utils/newConceptEnglish'

const newConceptAudioDir = process.env.NUXT_NEW_CONCEPT_AUDIO_DIR
  || fileURLToPath(new URL('./media/new-concept-english-2/', import.meta.url))
const newConceptAudioAvailable = Array.from({ length: NEW_CONCEPT_LESSON_COUNT }, (_, index) => index + 1)
  .every(lesson => existsSync(join(newConceptAudioDir, lessonAudioFilename(lesson))))
const legacySiteUrl = 'https://47.116.6.132'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  routeRules: {
    '/': { headers: { 'cache-control': 'private, no-store' } },
    '/blog/**': { headers: { 'cache-control': 'private, no-store' } },
    '/admin/**': { headers: { 'cache-control': 'private, no-store' } },
  },
  compatibilityDate: '2024-11-01',
  devtools: { enabled: false },

  // 开发环境避免 EMFILE（系统可打开文件数不足时 FSEvents 监听失败），改用轮询
  watchers: {
    chokidar: {
      usePolling: true,
      interval: 1000,
    },
  },

  vite: {
    server: {
      watch: {
        usePolling: true,
        interval: 1000,
      },
    },
  },

  modules: ['@nuxtjs/tailwindcss'],

  // 全局样式：正文排版（.doc-body）独立维护，便于按文档阅读体验调整
  css: ['~/assets/css/article.css'],

  tailwindcss: {
    cssPath: '~/assets/css/tailwind.css',
    configPath: 'tailwind.config',
  },

  // 站点基础配置（通过环境变量覆盖）
  runtimeConfig: {
    newConceptAudioDir,
    public: {
      siteName: process.env.SITE_NAME || '一页浮光',
      siteDescription: process.env.SITE_DESCRIPTION || '记录思考，分享知识',
      siteUrl: process.env.SITE_URL || legacySiteUrl,
      author: process.env.AUTHOR || 'sunlingyue',
      apiBase: process.env.API_BASE || `${legacySiteUrl}/api`,
      legacySiteUrl,
      newConceptAudioAvailable,
    },
  },

  // 开发服务器配置
  devServer: {
    port: 8080,
    host: '0.0.0.0'
  },

  app: {
    head: {
      charset: 'utf-8',
      viewport: 'width=device-width, initial-scale=1',
      htmlAttrs: { lang: 'zh-CN' },
      script: [{ src: '/theme-init.js', tagPosition: 'head' }],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg?v=2' },
        {
          rel: 'preconnect',
          href: 'https://fonts.googleapis.com',
        },
        {
          rel: 'preconnect',
          href: 'https://fonts.gstatic.com',
          crossorigin: '',
        },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
        },
      ],
    },
    pageTransition: { name: 'page', mode: 'out-in' },
  },
})
