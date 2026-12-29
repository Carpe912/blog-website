// cd backend && node -r ts-node/register --test test/*.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { SeriesAccess, SeriesAccessGuard } = require('../src/modules/posts/series-access')
const { createAdminSession } = require('../src/modules/auth/admin-session')

test('同一份缓存按访问者筛选，旧归属和新归属均不得泄露受限文章', () => {
  const guest = new SeriesAccess(new Set(['内部']), [1])
  const admin = new SeriesAccess(new Set(), [])
  const posts = [
    { id: 1, slug: 'moved', memberships: [{ series: '公开' }] },
    { id: 2, slug: 'shared', memberships: [{ series: '公开' }, { series: '内部' }] },
    { id: 3, slug: 'legacy', content: '<p>系列：内部</p>' },
    { id: 4, slug: 'listed', memberships: [{ series: '公开' }] },
  ]
  assert.deepEqual(posts.filter(p => guest.visible(p)), [posts[3]])
  assert.deepEqual(posts.filter(p => admin.visible(p)), posts)
  assert.throws(() => guest.check(1), { status: 404 })
  assert.deepEqual(guest.where, { id: { notIn: [1] } })
})

test('无效凭据按访客处理，有效会话才可查看全部文章', async t => {
  const old = process.env.ADMIN_TOKEN
  process.env.ADMIN_TOKEN = 'test-only'
  t.after(() => {
    if (old === undefined) delete process.env.ADMIN_TOKEN
    else process.env.ADMIN_TOKEN = old
  })
  const guard = new SeriesAccessGuard({
    restrictedSeries: { findMany: async () => [{ series: '内部' }] },
    post: { findMany: async ({ where }) => where.OR ? [{ id: 1 }] : [
      { id: 2, slug: 'legacy', content: '<p>系列：内部</p>' },
    ] },
  })
  async function read(token) {
    const request = { headers: { authorization: 'Bearer ' + token } }
    await guard.canActivate({ switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ setHeader: (_, value) => assert.match(value, /no-store/) }),
    }) })
    return request.access
  }
  assert.deepEqual([...(await read('invalid')).hidden], [1, 2])
  assert.equal((await read(createAdminSession())).hidden.size, 0)
})
