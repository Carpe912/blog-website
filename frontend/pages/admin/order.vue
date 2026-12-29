<script setup lang="ts">
definePageMeta({
  layout: 'default',
  pageTransition: false,
  middleware: () => {
    if (!useCookie('admin_token').value) {
      return navigateTo({ path: '/admin/login', query: { returnTo: '/admin/order' } })
    }
  },
})
</script>

<template>
  <ArticleArchive ordering />
</template>
