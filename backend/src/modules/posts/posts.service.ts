import type { SeriesAccess } from './series-access';
import {
  BadRequestException, Injectable, Logger, NotFoundException, ConflictException, OnApplicationBootstrap, OnModuleDestroy,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ARCHIVE_SERIES_ORDER_ID } from '../../prisma/patch-archive-series-order';
import { AiService } from './ai.service';
import { EmbeddingService, cosineSimilarity } from './embedding.service';
import { CreatePostDto } from './dto/create-post.dto';
import { UpdatePostDto } from './dto/update-post.dto';
import { QueryPostDto } from './dto/query-post.dto';
import { UpdateArchiveSeriesOrderDto } from './dto/update-archive-series-order.dto';
import { indexArticleGroups, seriesKey, type ArchivePost } from './article-groups';
import { UpdateSeriesPostOrderDto } from './dto/series-post-order.dto';
import { TAG_RULES } from './tag-vocabulary';
import { HARNESS, inferLegacyCatalog, normalizeMemberships, readCatalogHeader, type ArticleCatalog } from './article-catalog';
import { ChapterSearchService, normalizeSearchText } from './chapter-search.service';

function catalogFields(memberships: ArticleCatalog[]) {
  return {
    series: memberships[0]?.series ?? null,
    topic: memberships[0]?.topic ?? null,
    memberships: memberships.map(({ series, topic }) => ({ series, topic })),
  };
}

/** 去掉 HTML 标签与实体，得到纯文本 */
function plainText(html: string): string {
  return (html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-zA-Z#0-9]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 判定相关文章时忽略的「大路货」词：
 * 这些词几乎每篇都有，拿来匹配等于没匹配。
 */
const TOPIC_STOP_WORDS = new Set([
  'agent',
  'llm',
  'ai',
  'session',
  'tool',
  'tools',
  'api',
  'app',
  'the',
  'and',
  'for',
  'with',
  'from',
  '介绍',
  '详解',
  '解析',
  '源码',
  '深入',
  '理解',
  '原理',
  '实现',
  '机制',
  '架构',
  '设计',
  '系统',
  '核心',
  '技术',
  '文章',
  '总结',
  '实践',
  '学习',
  '教程',
  '完整',
  '如何',
  '什么',
  '怎么',
  '为什么',
  '一个',
  '进行',
  '通过',
  '以及',
  '我们',
  '可以',
]);

/**
 * 搜索词归一化：去掉口语化的尾巴
 * 「cordis相关的文章」→「cordis」
 */
function normalizeQuery(raw: string): string {
  return normalizeSearchText(raw)
    .trim()
    .replace(/[?!.。]+$/, '')
    .replace(/(?:\s*(?:相关|有关|类似)\s*的?\s*(?:文章|内容|博客|东西|资料)?|\s*的\s*(?:文章|内容|博客|东西|资料))$/, '')
    .replace(/^(搜索|搜|查找|找|查)(一下|下)?/g, '')
    .replace(/^\s*(关于|有关|类似|跟|和)\s*/g, '')
    .trim();
}

// 宽泛主题可以跨系列检索。协议名只匹配标题，避免正文偶尔提到 HTTP 就被召回。
const NETWORK_QUERIES = new Set(['网络', '计算机网络', 'network', 'networking', 'computer networking']);
const NETWORK_TITLE_TERMS = /\b(?:https?|tls|dns|tcp|udp|quic|websocket|cors|nginx)\b|网络|域名解析|反向代理|负载均衡|web\s*通信/;

/** 标签名归一化：去 #、多余空格和标点 */
function normalizeTagName(raw: string): string {
  return String(raw ?? '')
    .replace(/^[#＃\s]+/, '')
    .replace(/^["'「『]+|["'」』]+$/g, '')
    .replace(/[，,、；;。.！!？?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

const GENERIC_AUTO_TAGS = new Set(['源码解析', '软件设计', '前端工程', 'agent工程']);

function normalizeSpecificTags(raw: string[]): string[] {
  const tags = new Map<string, string>();
  for (const item of raw) {
    const name = normalizeTagName(item);
    const key = name.toLowerCase();
    if (
      name.length < 2 ||
      TOPIC_STOP_WORDS.has(key) ||
      GENERIC_AUTO_TAGS.has(key.replace(/\s+/g, '')) ||
      tags.has(key)
    ) continue;
    tags.set(key, name);
    if (tags.size === 3) break;
  }
  return [...tags.values()];
}

/** 由标签名推导 slug：英文转小写连字符，中文保留原字符 */
function tagSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[’'"]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fa5+-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** 从标题里切出候选术语：按标点和空格切段，再补上英文技术名词 */
function buildTopicTerms(post: any): Set<string> {
  const terms = new Set<string>();

  const push = (raw: string) => {
    const term = raw.trim().toLowerCase();
    if (term.length < 2 || term.length > 40) return;
    if (TOPIC_STOP_WORDS.has(term)) return;
    // 纯数字/纯标点没意义
    if (!/[\p{L}]/u.test(term)) return;
    terms.add(term);
  };

  // 1) AI 提取的关键词：本身就是术语，权重最高
  for (const kw of (post.aiKeywords ?? []) as string[]) push(kw);

  // 2) 标题切段：标题里的专有名词往往就是文章主题
  const segments = String(post.title ?? '').split(
    /[：:，,。、；;·—\-–—|/\\（）()\[\]【】「」『』“”"'’‘!？?\s]+/,
  );
  for (const seg of segments) push(seg);

  // 3) 标题里的英文/数字技术名（如 Compaction、B+Tree、dsh-tools）
  const latin = String(post.title ?? '').match(/[A-Za-z][A-Za-z0-9.#+_/-]{1,}/g) ?? [];
  for (const token of latin) push(token);

  return terms;
}

/**
 * 通用字段选择器 —— 不含 aiKeywords
 * 迁移前（列不存在）和迁移后均可正常使用。
 */
const POST_SELECT = {
  id: true,
  title: true,
  slug: true,
  excerpt: true,
  content: true,
  series: true,
  topic: true,
  memberships: true,
  published: true,
  listed: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  tags: { select: { tag: { select: { id: true, name: true, slug: true } } } },
  outgoingLinks: { where: { target: { published: true } }, select: { targetId: true } },
  incomingLinks: { where: { source: { published: true } }, select: { sourceId: true } },
} as const;

/**
 * 列表选择器仍要查 content —— 阅读时间按正文字数计算，
 * 但响应里会由 formatPost 剔除，避免全量列表把 8MB 正文传给前端。
 */
const POST_LIST_SELECT = POST_SELECT;

type PostText = { id: number; title: string; content: string };

function linkedIds(post: {
  outgoingLinks?: { targetId: number }[];
  incomingLinks?: { sourceId: number }[];
}) {
  return new Set([
    ...(post.outgoingLinks ?? []).map(link => link.targetId),
    ...(post.incomingLinks ?? []).map(link => link.sourceId),
  ]);
}

function createLinks(ids: number[]) {
  return [...new Set(ids)].map(id => ({ target: { connect: { id } } }));
}

async function writeWithLinks<T>(write: PromiseLike<T>, hasLinks: boolean) {
  try {
    return await write;
  } catch (error) {
    if (hasLinks && error instanceof Prisma.PrismaClientKnownRequestError
      && ['P2003', 'P2004', 'P2025'].includes(error.code)) {
      throw new BadRequestException('关联文章不存在，或与当前文章相同，请重新选择');
    }
    throw error;
  }
}

@Injectable()
export class PostsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PostsService.name);
  private chapterRefresh?: NodeJS.Timeout;
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly embedding: EmbeddingService,
    private readonly chapterSearch: ChapterSearchService,
  ) {}

  onApplicationBootstrap() {
    this.scheduleChapterRefresh();
  }

  onModuleDestroy() {
    if (this.chapterRefresh) clearTimeout(this.chapterRefresh);
  }

  private async seriesPosts(db: Prisma.TransactionClient, series: string) {
    const items = await db.post.findMany({
      where: { published: true, listed: true, OR: [
        { memberships: { array_contains: [{ series }] } },
        { memberships: { equals: [] } }, // 旧文章需从正文推断归属
      ] },
      select: { id: true, title: true, slug: true, createdAt: true, memberships: true, content: true },
    });
    return items.map(item => this.formatPost(item, false) as ArchivePost)
      .filter(post => post.memberships.some(entry => entry.series === series));
  }

  async getSeriesPostOrder(series: string, access: SeriesAccess) {
    const [posts, saved] = await Promise.all([
      this.seriesPosts(this.prisma, series),
      this.prisma.seriesPostOrder.findUnique({ where: { series } }),
    ]);
    const group = indexArticleGroups(posts.filter(post => !access.hidden.has(post.id)), saved ? [saved] : []).byKey.get(seriesKey(series));
    if (!group) throw new NotFoundException('该系列没有公开收录的文章');
    const articles = group.sections.flatMap(section => section.chapters.map(({ post }) => ({
      id: post.id, title: post.title, topic: section.topic,
    })));
    return { series, revision: saved?.revision ?? 0, postIds: articles.map(post => post.id), articles };
  }

  async updateSeriesPostOrder({ series, postIds, revision }: UpdateSeriesPostOrderDto) {
    return this.prisma.$transaction(async tx => {
      const posts = await this.seriesPosts(tx, series);
      const ids = new Set(posts.map(post => post.id));
      if (!ids.size || ids.size !== postIds.length || postIds.some(id => !ids.has(id))) {
        throw new ConflictException('请重新读取系列，提交所有公开收录文章的完整顺序');
      }
      if (revision === 0) {
        await tx.seriesPostOrder.createMany({ data: [{ series }], skipDuplicates: true });
      }
      const result = await tx.seriesPostOrder.updateMany({
        where: { series, revision }, data: { postIds, revision: { increment: 1 } },
      });
      if (!result.count) throw new ConflictException('文章顺序已更新，请重新读取后重试');
      return { series, postIds, revision: revision + 1 };
    });
  }

  async getArchiveSeriesOrder(access: SeriesAccess) {
    const order = await this.prisma.archiveSeriesOrder.findUniqueOrThrow({
      where: { id: ARCHIVE_SERIES_ORDER_ID },
      select: { keys: true, revision: true },
    });
    const hidden = new Set([...access.restricted].map(seriesKey));
    return { ...order, keys: order.keys.filter(key => !hidden.has(key)) };
  }

  async updateArchiveSeriesOrder({ keys, revision }: UpdateArchiveSeriesOrderDto) {
    try {
      return await this.prisma.archiveSeriesOrder.update({
        where: { id: ARCHIVE_SERIES_ORDER_ID, revision },
        data: { keys, revision: { increment: 1 } },
        select: { keys: true, revision: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('系列顺序已更新，请刷新后重试');
      }
      throw error;
    }
  }

  async findAll(query: QueryPostDto, access: SeriesAccess) {
    const { page = 1, limit = 10, search, published, listed } = query;
    const skip = (page - 1) * limit;

    const where: Prisma.PostWhereInput = access.where;
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { excerpt: { contains: search, mode: 'insensitive' } },
        { content: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (published !== undefined) where.published = published;
    if (listed !== undefined) where.listed = listed;

    const [total, items] = await Promise.all([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: POST_LIST_SELECT,
      }),
    ]);

    const data = items.map(item => this.formatPost(item, false, access));
    if (published && listed) {
      const groups = new Map<string, Set<number>>();
      for (const post of data) {
        for (const { series } of post.memberships) {
          if (!series) continue;
          if (!groups.has(series)) groups.set(series, new Set());
          groups.get(series).add(post.id);
        }
      }
      const orders = await this.prisma.seriesPostOrder.findMany({
        where: { series: { in: [...groups.keys()] } },
      });
      const seriesPostOrders = orders.map(order => ({
        ...order, postIds: order.postIds.filter(id => groups.get(order.series).has(id)),
      }));
      return { data, seriesPostOrders, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
    }
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: number, access?: SeriesAccess) {
    access?.check(id);
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: POST_SELECT,
    });
    if (!post) throw new NotFoundException(`文章 #${id} 不存在`);
    return this.formatPost(post, true, access);
  }

  async searchByQuery(rawQuery: string, access: SeriesAccess, limit = 12, postIds?: ReadonlySet<number>, page = 1, listedOnly = false) {
    const query = normalizeQuery(rawQuery);
    if (!query || postIds?.size === 0) {
      return { data: [], meta: { total: 0, page, limit, query, semantic: false } };
    }

    const corpus = (await this.getCorpus()).filter(post => access.visible(post));
    const candidates = corpus.filter(post => (!postIds || postIds.has(post.id)) && (!listedOnly || post.listed));
    const matchesQuery = (value: string) => normalizeSearchText(value).includes(query);
    const isNetworkQuery = NETWORK_QUERIES.has(query);
    const matchBodyText = query.length >= 2 && !isNetworkQuery;
    const matches = candidates.map((post) => {
      const title = normalizeSearchText(post.title);
      const memberships: ArticleCatalog[] = Array.isArray(post.memberships) && post.memberships.length
        ? [post, ...post.memberships]
        : [post, inferLegacyCatalog(post.slug, readCatalogHeader(post.content ?? ''))];
      const inTopic = memberships.some(({ topic }) => matchesQuery(topic));
      const heading = query.length >= 2 ? this.chapterSearch.findHeading(post.id, matchesQuery) : undefined;
      let lexical = 0;
      if (title.includes(query)) lexical = inTopic ? 1.1 : 1;
      else if (inTopic) lexical = 0.9;
      else if (heading) lexical = 0.82;
      else if (isNetworkQuery && NETWORK_TITLE_TERMS.test(title)) lexical = 0.8;
      else if (memberships.some(({ series }) => matchesQuery(series))) lexical = 0.75;
      else if (post.tags.some(({ tag }) => matchesQuery(tag.name))) lexical = 0.7;
      else if (post.aiKeywords.some(matchesQuery)) lexical = 0.65;
      return { post, lexical, heading, inExcerpt: matchesQuery(post.excerpt) };
    });

    const { matches: body, available } = await this.chapterSearch.rank(query, candidates, matchBodyText);

    const ranked = matches.map(({ post, lexical, heading, inExcerpt }) => {
      const evidence = body.get(post.id);
      const relevance = evidence?.relevance ?? 0;
      const cos = evidence?.similarity ?? 0;
      const metadata = lexical || (inExcerpt && (!isNetworkQuery || cos >= 0.45) ? 0.55 : 0);
      // 保留「网络」这类专题词按标题优先的规则，其余查询由正文相关性主导。
      let score = Math.max(metadata * 0.65, relevance);
      if (isNetworkQuery) {
        score = metadata || (relevance > 0 ? cos * 0.5 : 0);
        if (lexical) score += cos * 0.09;
      } else if (relevance > 0) {
        score += metadata * 0.08;
      }
      const matchedHeading = heading ?? evidence?.heading;
      return { post, score, matchedHeading };
    })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || b.post.id - a.post.id);

    const start = (page - 1) * limit;
    return {
      data: ranked.slice(start, start + limit).map(({ post, score, matchedHeading }) => {
        const { aiKeywords, ...rest } = post;
        return { ...this.formatPost(rest, false, access), score: Number(score.toFixed(3)), matchedHeading };
      }),
      meta: { total: ranked.length, page, limit, query, semantic: available },
    };
  }

  async findBySlug(slug: string, access: SeriesAccess) {
    const post = await this.prisma.post.findUnique({
      where: { slug, AND: access.where },
      select: POST_SELECT,
    });
    if (!post) throw new NotFoundException(`文章 "${slug}" 不存在`);
    return this.formatPost(post, true, access);
  }

  findAssociations(id: number, access: SeriesAccess) {
    access.check(id);
    return this.prisma.post.findMany({
      where: {
        ...access.where,
        published: true,
        OR: [
          { incomingLinks: { some: { source: { id, published: true } } } },
          { outgoingLinks: { some: { target: { id, published: true } } } },
        ],
      },
      orderBy: [{ listed: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, title: true, slug: true, listed: true },
    });
  }

  findAssociationOptions() {
    return this.prisma.post.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, title: true, slug: true, series: true, published: true },
    });
  }

  async findAssociationSettings(id: number) {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: {
        listed: true,
        outgoingLinks: { select: { target: { select: { id: true, title: true, slug: true, series: true, published: true } } } },
      },
    });
    if (!post) throw new NotFoundException(`文章 #${id} 不存在`);
    return { listed: post.listed, articles: post.outgoingLinks.map(link => link.target) };
  }

  async create(dto: CreatePostDto) {
    const slug = await this.resolveSlug(dto.slug);
    const published = dto.published ?? false;
    const memberships = normalizeMemberships(dto.memberships ?? [
      dto.series === undefined && dto.topic === undefined
        ? inferLegacyCatalog(slug, readCatalogHeader(dto.content))
        : { series: dto.series, topic: dto.topic },
    ]);

    const [excerpt, tagNames] = published
      ? await Promise.all([
        this.resolveExcerpt(dto.title, dto.content, dto.excerpt),
        this.proposeTags(dto.title, dto.content),
      ])
      : [dto.excerpt?.trim() || null, []];

    const created = await writeWithLinks(this.prisma.post.create({
      data: {
        title: dto.title,
        slug,
        content: dto.content,
        excerpt,
        ...catalogFields(memberships),
        published,
        listed: dto.listed,
        publishedAt: published ? new Date() : null,
        ...(dto.associatedPostIds?.length ? { outgoingLinks: { create: createLinks(dto.associatedPostIds) } } : {}),
      },
      select: POST_SELECT,
    }), Boolean(dto.associatedPostIds?.length));

    // 标签在响应前写入：接口一返回，文章就带标签，调用方无需传参
    if (tagNames.length > 0) {
      try {
        await this.applyTags(created, tagNames);
      } catch (err) {
        this.logger.error(`文章 #${created.id} 标签写入失败`, err);
      }
    }

    // 异步提取 AI 关键词（不阻塞响应）
    if (published) {
      this._asyncRefreshKeywords(created);
      this.invalidateCorpusCache();
    }

    return this.findOne(created.id);
  }

  async update(id: number, dto: UpdatePostDto) {
    const current = await this.findOne(id);
    const { published, excerpt, slug, memberships, series, topic, associatedPostIds, ...postData } = dto;
    if (associatedPostIds?.includes(id)) throw new BadRequestException('不能关联当前文章');

    if (slug && slug !== current.slug) {
      const conflict = await this.prisma.post.findFirst({
        where: { slug, NOT: { id } },
        select: { id: true },
      });
      if (conflict) throw new ConflictException('slug 已存在');
    }

    const nextPublished = published ?? current.published;
    const contentChanged =
      postData.content !== undefined && postData.content !== current.content;
    const generateExcerpt = nextPublished && excerpt === undefined
      && (!current.excerpt || (current.published && contentChanged));
    let nextExcerpt: string | null | undefined;
    if (excerpt !== undefined) {
      nextExcerpt = excerpt?.trim() || null;
    } else if (generateExcerpt) {
      nextExcerpt = await this.resolveExcerpt(
        postData.title ?? current.title,
        postData.content ?? current.content,
      );
    }

    const publishedAt =
      published === true
        ? current.publishedAt ?? new Date()
        : published === false
          ? null
          : undefined;

    const data: Prisma.PostUpdateInput = {
      ...postData,
      ...(slug ? { slug } : {}),
      ...(nextExcerpt !== undefined ? { excerpt: nextExcerpt } : {}),
      ...(published !== undefined ? { published } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
      ...(associatedPostIds === undefined ? {} : {
        outgoingLinks: { deleteMany: {}, create: createLinks(associatedPostIds) },
      }),
    };
    const where: Prisma.PostWhereUniqueInput = {
      id,
      published: current.published,
      ...(generateExcerpt ? {
        excerpt: current.excerpt,
        ...(postData.title === undefined ? { title: current.title } : {}),
        ...(postData.content === undefined ? { content: current.content } : {}),
      } : {}),
    };
    const write = memberships === undefined && (series !== undefined || topic !== undefined)
      // 兼容旧接口的局部更新，读取第一项时锁定行，保留已保存的其他归属。
      ? this.prisma.$transaction(async tx => {
        const [row] = await tx.$queryRaw<{ memberships: ArticleCatalog[] }[]>`
          SELECT "memberships" FROM "Post" WHERE "id" = ${id} FOR UPDATE
        `;
        if (!row) throw new NotFoundException(`文章 #${id} 不存在`);
        const [first, ...rest] = row.memberships;
        const next = normalizeMemberships([{
          series: series === undefined ? first?.series : series,
          topic: topic === undefined ? first?.topic : topic,
        }, ...rest]);
        return tx.post.update({ where, data: { ...data, ...catalogFields(next) } });
      })
      : this.prisma.post.update({
        where,
        data: memberships === undefined ? data : { ...data, ...catalogFields(normalizeMemberships(memberships)) },
      });
    try {
      await writeWithLinks(write, Boolean(associatedPostIds?.length));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('文章已变化，请刷新后重试');
      }
      throw error;
    }

    const updated = await this.findOne(id);
    if (current.published || updated.published) this.invalidateCorpusCache();
    if (updated.published) {
      const needsRefresh = !current.published || updated.title !== current.title || updated.content !== current.content;
      if (needsRefresh) this._asyncRefreshKeywords(updated);
      if (needsRefresh || updated.tags.length === 0) this._asyncRefreshTags(updated);
    }

    return updated;
  }

  async remove(id: number) {
    await this.findOne(id);
    const removed = await this.prisma.post.delete({ where: { id } });
    if (removed.published) this.invalidateCorpusCache();
    return removed;
  }

  // ── 手动刷新 AI 关键词（管理接口）────────────────────────────────────────
  async refreshKeywords(id: number) {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: { id: true, title: true, content: true, published: true },
    });
    if (!post) throw new NotFoundException(`文章 #${id} 不存在`);

    if (!post.published) throw new BadRequestException('文章发布后才能刷新关键词');
    const keywords = await this.ai.extractKeywords(post.title, post.content);

    let written: boolean;
    try {
      written = await this.writeKeywords(post, keywords);
    } catch {
      return { id, aiKeywords: keywords, warning: '数据库迁移尚未执行，关键词未持久化' };
    }
    if (!written) throw new ConflictException('文章内容或发布状态已变化，请重试');

    return { id, aiKeywords: keywords };
  }

  // ── 手动刷新标签（管理接口）─────────────────────────────────────────────
  async refreshTags(id: number) {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: { id: true, title: true, content: true, published: true },
    });
    if (!post) throw new NotFoundException(`文章 #${id} 不存在`);

    if (!post.published) throw new BadRequestException('文章发布后才能刷新标签');
    const tags = await this.syncTags(post);
    return { id, tags };
  }

  // ── 给存量文章补标签（管理接口，逐篇调用模型，按 id 升序）───────────────
  async backfillTags(limit = 50) {
    const posts = await this.prisma.post.findMany({
      where: { published: true },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: Math.min(Math.max(limit, 1), 200),
    });

    let tagged = 0;
    for (const { id } of posts) {
      try {
        const tags = await this.refreshTags(id);
        if (tags.tags.length > 0) tagged += 1;
      } catch (err) {
        this.logger.error(`文章 #${id} 补标签失败`, err);
      }
    }

    return { total: posts.length, tagged };
  }

  // ── 标签体系：复审 / 重建 / 全量重打 ─────────────────────────────────────
  //
  // 仅由管理接口显式触发，与日常的单篇标签生成分开。

  /** 复审词表；返回是否发生变化 */
  async reviewVocabulary() {
    const posts = await this.loadPostsForTags();
    if (posts.length === 0) return { changed: false, reason: 'no-posts' };

    const current = await this.loadTagCounts();
    const proposed = await this.ai.proposeVocabulary(
      posts.map((p) => ({ title: p.title, excerpt: p.excerpt })),
      current.map((t) => ({ name: t.name, count: t._count.posts })),
    );

    const vocabulary = this.normalizeVocabulary(proposed);
    if (vocabulary.length === 0) {
      return { changed: false, reason: 'empty-proposal' };
    }

    const previous = current.map((t) => t.name);
    if (this.isSameVocabulary(vocabulary, previous)) {
      return { changed: false, vocabulary };
    }

    const stats = await this.retagAll(vocabulary, posts);
    this.logger.log(`标签体系已更新：${previous.join('、')} → ${vocabulary.join('、')}`);
    return { changed: true, previous, vocabulary, ...stats };
  }

  // ── 重建标签体系（管理接口，dryRun 只预览词表）──────────────────────────
  async rebuildTags(dryRun = false) {
    const posts = await this.loadPostsForTags();
    if (posts.length === 0) {
      return { posts: 0, vocabulary: [], retagged: 0, pruned: 0, dryRun };
    }

    const current = await this.loadTagCounts();
    const proposed = await this.ai.proposeVocabulary(
      posts.map((p) => ({ title: p.title, excerpt: p.excerpt })),
      current.map((t) => ({ name: t.name, count: t._count.posts })),
    );

    const vocabulary = this.normalizeVocabulary(proposed);
    if (vocabulary.length === 0) {
      return {
        posts: posts.length,
        vocabulary: [],
        retagged: 0,
        pruned: 0,
        dryRun,
        warning: '模型没有返回可用词表，未做改动',
      };
    }

    if (dryRun) {
      return {
        posts: posts.length,
        vocabulary,
        current: current.map((t) => `${t.name}(${t._count.posts})`),
        dryRun: true,
      };
    }

    const stats = await this.retagAll(vocabulary, posts);
    return { posts: posts.length, vocabulary, ...stats, dryRun: false };
  }

  private async loadPostsForTags() {
    return this.prisma.post.findMany({
      where: { published: true },
      select: { id: true, title: true, excerpt: true, content: true },
      orderBy: { id: 'asc' },
    });
  }

  private async loadTagCounts() {
    return this.prisma.tag.findMany({
      select: { name: true, _count: { select: { posts: true } } },
      orderBy: { posts: { _count: 'desc' } },
    });
  }

  /** 按给定词表重打已发布文章，清理已无关联的旧标签。 */
  private async retagAll(vocabulary: string[], posts: PostText[]) {
    for (const name of vocabulary) {
      await this.ensureTag(name);
    }

    const failures: number[] = [];
    let retagged = 0;

    for (const post of posts) {
      try {
        const raw = await this.ai.generateTags(post.title, post.content, vocabulary);
        let tags = this.canonicalizeTags(raw, vocabulary);
        if (tags.length === 0) {
          tags = this.fallbackTags(post.title, post.content, vocabulary);
        }
        if (tags.length === 0 || !(await this.applyTags(post, tags))) {
          failures.push(post.id);
          continue;
        }
        retagged += 1;
      } catch (err) {
        this.logger.error(`文章 #${post.id} 重打标签失败`, err);
        failures.push(post.id);
      }
    }

    // 已重打的旧标签可以清理；仍有关联的标签可能属于失败或并发新增的文章。
    const pruned = await this.prisma.tag.deleteMany({
      where: { name: { notIn: vocabulary }, posts: { none: {} } },
    });

    this.invalidateCorpusCache();
    return { retagged, pruned: pruned.count, failures };
  }

  /** 比较两套词表（忽略顺序与大小写） */
  private isSameVocabulary(a: string[], b: string[]): boolean {
    const normalize = (list: string[]) =>
      [...new Set(list.map((n) => n.trim().toLowerCase()))].sort();
    const left = normalize(a);
    const right = normalize(b);
    return left.length === right.length && left.every((v, i) => v === right[i]);
  }

  /** 词表归一化：去重、英文小写，最多 15 个 */
  private normalizeVocabulary(raw: string[]): string[] {
    const out: string[] = [];
    for (const item of raw) {
      const name = normalizeTagName(String(item));
      if (!name) continue;
      const normalized = /[\u4e00-\u9fa5]/.test(name) ? name : name.toLowerCase();
      if (out.some((n) => n.toLowerCase() === normalized.toLowerCase())) continue;
      out.push(normalized);
      if (out.length >= 15) break;
    }
    return out;
  }

  // ── 上一篇 / 下一篇 ───────────────────────────────────────────────────────
  async findAdjacentBySlug(slug: string, access: SeriesAccess) {
    const post = await this.prisma.post.findUnique({
      where: { slug, AND: access.where },
      select: { id: true, createdAt: true },
    });
    if (!post) throw new NotFoundException(`文章 "${slug}" 不存在`);

    const [prev, next] = await Promise.all([
      this.prisma.post.findFirst({
        where: { ...access.where, published: true, listed: true, createdAt: { lt: post.createdAt } },
        orderBy: { createdAt: 'desc' },
        select: { title: true, slug: true },
      }),
      this.prisma.post.findFirst({
        where: { ...access.where, published: true, listed: true, createdAt: { gt: post.createdAt } },
        orderBy: { createdAt: 'asc' },
        select: { title: true, slug: true },
      }),
    ]);

    return { prev: prev ?? null, next: next ?? null };
  }

  // ── 相关文章：本文正文里"提到了什么"，再找讲解该概念的文章 ────────────────
  //
  // 旧实现只看「AI 关键词集合的交集」，命中不足时还用最新文章补齐，
  // 结果就是每篇文末都挂着几篇无关的最新文章。
  //
  // 现在的判定口径：
  //   1. 候选文章的主题词 = AI 关键词 + 标题切分出的术语（含英文技术名）
  //   2. 只有当这些主题词真正出现在**当前文章的标题/摘要/正文**里，才算命中
  //   3. 命中词的权重按 IDF 计算 —— 越少见越值钱，
  //      "Agent""Session"这类几乎每篇都有的词几乎不加分
  //   4. 命中太少或过于大众的文章直接丢弃，宁可少显示也不凑数（不再用最新文章兜底）
  async findRelatedBySlug(slug: string, access: SeriesAccess, limit = 3) {
    const corpus = (await this.getCorpus()).filter(post => access.visible(post));
    const current = corpus.find((p) => p.slug === slug);
    if (!current) throw new NotFoundException(`文章 "${slug}" 不存在`);

    const associated = linkedIds(current);
    const others = corpus.filter(p => p.id !== current.id && p.listed && !associated.has(p.id));
    if (others.length === 0) return [];

    const total = corpus.length;
    // 当前文章的检索文本：标题权重最高，其次摘要、正文
    const curTitle = current.title.toLowerCase();
    const curExcerpt = (current.excerpt ?? '').toLowerCase();
    const curBody = plainText(current.content).toLowerCase();
    const curAll = `${curTitle}\n${curExcerpt}\n${curBody}`;

    const terms = new Map<number, string[]>(); // 候选文章 id → 主题词
    for (const p of others) terms.set(p.id, Array.from(buildTopicTerms(p)));

    // 文档频率（词出现在多少篇文章里），用于 IDF 加权
    const df = new Map<string, number>();
    for (const list of terms.values()) {
      for (const t of list) df.set(t, (df.get(t) ?? 0) + 1);
    }

    const scored = others.map((p) => {
      const list = terms.get(p.id) ?? [];
      let score = 0;
      let strongHits = 0; // 命中且不算大众的词数量
      let rareHits = 0; // 命中且极少见的词数量

      for (const term of list) {
        if (!curAll.includes(term)) continue;

        const freq = df.get(term) ?? 1;
        // 稀有度权重：全站都有的词趋近 0，只有少数文章提到的词最高
        const idf = Math.log(1 + total / freq);
        // 出现在标题里的概念，说明本文真的在讲它
        const weight = curTitle.includes(term) ? 2.4 : curExcerpt.includes(term) ? 1.6 : 1;
        score += idf * weight;

        if (freq <= Math.max(3, Math.ceil(total * 0.4))) strongHits += 1;
        if (freq <= 3 && term.length >= 3) rareHits += 1;
      }

      return { post: p, score, strongHits, rareHits };
    });

    // 相关性门槛：至少 2 个非大众主题词，或 1 个罕见的专有概念
    const passed = scored.filter(
      (s) => s.score > 0 && (s.strongHits >= 2 || s.rareHits >= 1),
    );
    if (passed.length === 0) return [];

    passed.sort((a, b) => b.score - a.score);
    const best = passed[0].score;

    // ── 用向量语义相似度给"已经过了关键词门槛"的候选排序 ──
    // 关键词门槛保证「本文确实提到了这篇讲的东西」，向量负责判断
    // 「提到的那件事，跟那篇文章的主线有多近」。向量不可用时退回关键词分。
    const ranked = await this.rankByEmbedding(current, passed, best);

    // 与最佳结果差距过大的尾部去掉，避免"勉强相关"凑数
    const topScore = ranked[0]?.final ?? 1;
    const kept = ranked
      .filter((s) => s.final >= topScore * 0.35)
      .slice(0, limit);

    return kept.map((s) => {
      const { content, aiKeywords, ...rest } = s.post as any;
      return this.formatPost(rest, true, access);
    });
  }

  /** 关键词分（0~1，按本次最高分归一）与余弦相似度加权，得到最终排序分 */
  private async rankByEmbedding(
    current: any,
    candidates: { post: any; score: number }[],
    bestScore: number,
  ) {
    const baseline = candidates.map((c) => ({
      ...c,
      cos: 0,
      final: bestScore > 0 ? c.score / bestScore : 0,
    }));

    if (!this.embedding.enabled || candidates.length === 0) return baseline;

    const texts = [current, ...candidates.map((c) => c.post)].map((p) =>
      `${p.title}\n${p.excerpt ?? ''}\n${plainText(p.content).slice(0, 3000)}`,
    );
    const vectors = await this.embedding.embedMany(texts);
    const curVec = vectors[0];
    if (!curVec) return baseline;

    return baseline
      .map((c, i) => {
        const cos = vectors[i + 1] ? cosineSimilarity(curVec, vectors[i + 1]!) : 0;
        return {
          ...c,
          cos,
          // 语义占七成：同样是"提到了"，讲同一件事的文章更该排在前面
          final: cos * 0.7 + c.final * 0.3,
        };
      })
      .sort((a, b) => b.final - a.final);
  }

  // ── 私有：全站文章语料（带 5 分钟缓存，写操作后立即失效）─────────────────
  private corpusCache: { at: number; posts: any[] } | null = null;
  private corpusVersion = 0;
  private static readonly CORPUS_TTL = 5 * 60 * 1000;

  private async getCorpus(): Promise<any[]> {
    const now = Date.now();
    if (this.corpusCache && now - this.corpusCache.at < PostsService.CORPUS_TTL) {
      return this.corpusCache.posts;
    }

    const version = this.corpusVersion;
    const baseSelect = {
      id: true,
      title: true,
      slug: true,
      series: true,
      topic: true,
      memberships: true,
      excerpt: true,
      content: true,
      createdAt: true,
      listed: true,
      tags: POST_SELECT.tags,
      outgoingLinks: POST_SELECT.outgoingLinks,
      incomingLinks: POST_SELECT.incomingLinks,
    };

    let rows: any[];
    try {
      rows = await (this.prisma.post as any).findMany({
        where: { published: true },
        select: { ...baseSelect, aiKeywords: true },
      });
    } catch {
      // aiKeywords 列还没迁移时降级：只靠标题里的术语
      rows = await this.prisma.post.findMany({
        where: { published: true },
        select: baseSelect,
      });
    }

    if (version !== this.corpusVersion) return this.getCorpus();
    const posts = rows.map((r) => ({ ...r, aiKeywords: r.aiKeywords ?? [] }));
    this.chapterSearch.prepare(posts);
    this.corpusCache = { at: now, posts };
    return posts;
  }

  private invalidateCorpusCache() {
    this.corpusVersion++;
    this.corpusCache = null;
    this.scheduleChapterRefresh();
  }

  private scheduleChapterRefresh() {
    if (!this.embedding.enabled || this.chapterRefresh) return;
    this.chapterRefresh = setTimeout(() => {
      this.chapterRefresh = undefined;
      void this.getCorpus().catch(error => this.logger.warn('无法读取章节索引所需的文章：' + error.message));
    }, 250);
    this.chapterRefresh.unref();
  }

  // ── 私有：slug 生成与校验 ─────────────────────────────────────────────────
  private async resolveSlug(input?: string): Promise<string> {
    const provided = input?.trim();
    if (provided) {
      const exists = await this.prisma.post.findUnique({
        where: { slug: provided },
        select: { id: true },
      });
      if (exists) throw new ConflictException('slug 已存在');
      return provided;
    }

    // 未填写时随机生成，重试 5 次规避极小概率的碰撞
    for (let i = 0; i < 5; i++) {
      const slug = this.randomSlug();
      const exists = await this.prisma.post.findUnique({
        where: { slug },
        select: { id: true },
      });
      if (!exists) return slug;
    }
    throw new ConflictException('slug 生成失败，请稍后重试');
  }

  private randomSlug(): string {
    const time = Date.now().toString(36).slice(-5);
    const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
    return `${time}${rand}`;
  }

  // ── 私有：摘要生成 ───────────────────────────────────────────────────────
  private async resolveExcerpt(
    title: string,
    content: string,
    provided?: string,
  ): Promise<string | null> {
    const text = provided?.trim();
    if (text) return text;

    const ai = await this.ai.generateExcerpt(title, content);
    if (ai) return ai;

    // 模型不可用时的兜底：取正文前 120 字
    return this.fallbackExcerpt(content);
  }

  private fallbackExcerpt(content: string): string | null {
    const plain = content
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return plain ? plain.slice(0, 120) : null;
  }

  // ── 私有：标签生成与落库 ─────────────────────────────────────────────────
  //
  // 每篇独立生成；写入时由 ensureTag 复用同名标签。
  private async proposeTags(title: string, content: string): Promise<string[]> {
    const generated = normalizeSpecificTags(await this.ai.generateTags(title, content));
    if (generated.length > 0) return generated;

    // 模型不可用时只从标题主语取词，避免正文偶然提到的泛词成为标签。
    const subject = title.split(/[：:｜|？?]/, 1)[0]
      .replace(/^(?:深入理解|深入解析)\s*/, '')
      .replace(/\s*(?:源码深度解析|深度解析|全解析|详解)$/, '');
    return normalizeSpecificTags(subject.split(/\s+(?:与|和|vs\.?)\s+|[、，,]/i));
  }

  /** 把模型输出对齐到词表原词（大小写不敏感），去重并限制 3 个 */
  private canonicalizeTags(raw: string[], vocabulary: string[]): string[] {
    const map = new Map(vocabulary.map((name) => [name.toLowerCase(), name]));
    const out: string[] = [];

    for (const item of raw) {
      const key = normalizeTagName(item).toLowerCase();
      const hit = map.get(key);
      if (!hit || out.includes(hit)) continue;
      out.push(hit);
      if (out.length >= 3) break;
    }

    return out;
  }

  /** 关键词兜底：按规则命中，只保留词表里有的标签 */
  private fallbackTags(title: string, content: string, vocabulary: string[]): string[] {
    const text = `${title}\n${plainText(content).slice(0, 1500)}`;
    const allowed = new Set(vocabulary.map((n) => n.toLowerCase()));
    const out: string[] = [];

    for (const rule of TAG_RULES) {
      if (!rule.test.test(text)) continue;
      for (const name of rule.tags) {
        if (!allowed.has(name.toLowerCase()) || out.includes(name)) continue;
        out.push(name);
        if (out.length >= 3) return out;
      }
    }

    return out;
  }

  /** 生成标签并写入关联，返回实际落库的标签 */
  private async syncTags(post: PostText) {
    const names = await this.proposeTags(post.title, post.content);
    if (names.length === 0 || !(await this.applyTags(post, names))) return [];
    this.invalidateCorpusCache();
    return this.prisma.tag.findMany({
      where: { posts: { some: { postId: post.id } } },
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' },
    });
  }

  /** 把标签名写入 PostTag（整体替换，保证与最新正文一致） */
  private async applyTags({ id, title, content }: PostText, names: string[]): Promise<boolean> {
    const tagIds: number[] = [];
    for (const name of names) {
      tagIds.push(await this.ensureTag(name));
    }

    return this.prisma.$transaction(async tx => {
      const [current] = await tx.$queryRaw<{ id: number }[]>`
        SELECT "id" FROM "Post" WHERE "id" = ${id} AND "published"
          AND "title" = ${title} AND "content" = ${content} FOR UPDATE
      `;
      if (!current) return false;
      await tx.postTag.deleteMany({ where: { postId: id } });
      await tx.postTag.createMany({
        data: tagIds.map((tagId) => ({ postId: id, tagId })),
        skipDuplicates: true,
      });
      return true;
    });
  }

  /** 按名称取标签 id，不存在则新建（slug 冲突时自动加后缀）*/
  private async ensureTag(name: string): Promise<number> {
    const found = await this.prisma.tag.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (found) return found.id;

    const base = tagSlug(name) || `tag-${Date.now().toString(36)}`;

    for (let i = 0; i < 5; i++) {
      const slug = i === 0 ? base : `${base}-${i + 1}`;
      try {
        const created = await this.prisma.tag.create({
          data: { name, slug },
          select: { id: true },
        });
        return created.id;
      } catch (err: any) {
        // 并发下同名标签已被创建，回查即可
        const again = await this.prisma.tag.findFirst({
          where: { name: { equals: name, mode: 'insensitive' } },
          select: { id: true },
        });
        if (again) return again.id;
        // 只有 slug 撞车才换后缀重试，其它错误直接抛
        if (err?.code !== 'P2002') throw err;
      }
    }

    throw new ConflictException(`标签「${name}」创建失败`);
  }

  // ── 私有：fire-and-forget 标签刷新 ───────────────────────────────────────
  private _asyncRefreshTags(post: PostText): void {
    this.syncTags(post).catch((err) => {
      this.logger.error(`文章 #${post.id} 标签刷新失败`, err);
    });
  }

  // ── 私有：fire-and-forget 关键词提取 ─────────────────────────────────────
  private _asyncRefreshKeywords(post: PostText): void {
    this.ai
      .extractKeywords(post.title, post.content)
      .then(keywords => {
        if (keywords.length > 0) return this.writeKeywords(post, keywords);
      })
      .catch(() => {
        /* 静默失败 */
      });
  }

  private async writeKeywords({ id, title, content }: PostText, keywords: string[]) {
    const { count } = await this.prisma.post.updateMany({
      where: { id, title, content, published: true },
      data: { aiKeywords: keywords },
    });
    if (count > 0) this.invalidateCorpusCache();
    return count > 0;
  }

  // ── 工具 ─────────────────────────────────────────────────────────────────
  private formatPost(post: any, withContent = true, access?: SeriesAccess) {
    // 中文约 400 字/分钟，最少 1 分钟
    const readingTime = Math.max(1, Math.round((post.content ?? '').length / 400));
    // Prisma 返回的是 PostTag 关联数组，摊平成标签对象
    const tags = Array.isArray(post.tags)
      ? post.tags.map((item: any) => item.tag).filter(Boolean)
      : [];
    const { outgoingLinks, incomingLinks, ...article } = post;
    const associatedCount = [...linkedIds({ outgoingLinks, incomingLinks })].filter(id => !access?.hidden.has(id)).length;
    if (withContent) return { ...article, tags, readingTime, associatedCount };
    // 列表接口不传正文：单篇几十 KB，全量一百多篇会有 8MB。
    // 有旧文章没录 memberships，用正文头部的目录信息补一次，避免前端丢掉归属。
    const { content, ...rest } = article;
    const memberships = Array.isArray(post.memberships) && post.memberships.length
      ? post.memberships
      : normalizeMemberships([inferLegacyCatalog(post.slug, readCatalogHeader(content ?? ''))]);
    // 目录只需要篇号，避免把整篇 HTML 放进列表。
    const header = memberships.some((entry: ArticleCatalog) => entry.series === HARNESS)
      ? readCatalogHeader(content ?? '')
      : undefined;
    const seriesNumber = header?.series === HARNESS ? header.number : undefined;
    return { ...rest, memberships, tags, readingTime, associatedCount, seriesNumber };
  }
}
