import {
  AI_ENGINEERING, FRONTEND, HARNESS, JAVASCRIPT, MCP, NEW_CONCEPT_ENGLISH_2, ONTOLOGY,
} from '../../backend/src/modules/posts/article-catalog'
import { seriesKey } from '../../backend/src/modules/posts/article-groups'

export * from '../../backend/src/modules/posts/article-groups'

// 保留首页已有的系列顺序，后续系列按首次收录顺序接在末尾。
export const archiveSeriesOrder = new Map([
  HARNESS,
  NEW_CONCEPT_ENGLISH_2,
  AI_ENGINEERING,
  'Node.js 底层原理与工程实践',
  FRONTEND,
  'AI 时代前端工程能力扩展阅读',
  'Agent 工程师核心技术问答：从基础原理到企业级架构',
  'Web Accessibility 与无障碍工程',
  'HTML、CSS 与浏览器布局原理',
  'Text-to-SQL、业务语义建模与 Agent 查询引擎',
  ONTOLOGY,
  MCP,
  JAVASCRIPT,
].map((title, index) => [seriesKey(title), index]))
