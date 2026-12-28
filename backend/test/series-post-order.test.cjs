// cd backend && node -r ts-node/register --test test/series-post-order.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { indexArticleGroups, seriesKey } = require('../src/modules/posts/article-groups')
const { HARNESS } = require('../src/modules/posts/article-catalog')

function article(id, topic) {
  return {
    id, slug: String(id), title: String(id), createdAt: new Date(2026, 0, id).toISOString(),
    memberships: [{ series: '主系列', topic }, { series: '副系列', topic: null }],
  }
}

const posts = [article(3, '甲'), article(2, '乙'), article(1, '甲')]
posts[2].memberships.push({ series: '主系列', topic: '乙' })

function ids(group) {
  return group.sections.flatMap(section => section.chapters.map(chapter => chapter.post.id))
}

test('默认保留原有专题分组、时间顺序和同系列去重', () => {
  const { byKey } = indexArticleGroups(posts)
  assert.deepEqual(ids(byKey.get(seriesKey('主系列'))), [1, 3, 2])
  assert.deepEqual(ids(byKey.get(seriesKey('副系列'))), [1, 2, 3])
})

test('跨专题移动只改变指定系列的顺序和序号，忽略失效 ID，新文章排在末尾', () => {
  const { byKey, positions } = indexArticleGroups([...posts, article(4, '甲')], [
    { series: '主系列', revision: 1, postIds: [3, 99, 2, 1] },
  ])
  const main = byKey.get(seriesKey('主系列'))
  assert.deepEqual(ids(main), [3, 2, 1, 4])
  assert.deepEqual(main.sections.map(section => section.topic), ['甲', '乙', '甲'])
  assert.equal(positions.get('1').find(entry => entry.groupKey === main.key).index, 3)
  assert.deepEqual(ids(byKey.get(seriesKey('副系列'))), [1, 2, 3, 4])
  assert.deepEqual(ids([...byKey.values()].find(group => group.title === '甲')), [1, 3, 4])
})

test('原有篇号在未手动排序前生效', () => {
  const numbered = [1, 2].map(id => ({
    ...article(id, null), memberships: [{ series: HARNESS, topic: null }], seriesNumber: 3 - id,
  }))
  const key = seriesKey(HARNESS)
  assert.deepEqual(ids(indexArticleGroups(numbered).byKey.get(key)), [2, 1])
  const order = { series: HARNESS, postIds: [1, 2], revision: 1 }
  assert.deepEqual(ids(indexArticleGroups(numbered, [order]).byKey.get(key)), [1, 2])
})
