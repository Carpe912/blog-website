import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import sanitizeHtml = require('sanitize-html');
import { readArticleHeadings } from './article-headings';
import { EmbeddingService } from './embedding.service';

type Source = { id: number; title: string; content: string };
export type SearchHeading = { id: string; text: string };
type Passage = { heading?: SearchHeading; input: string; text: string; supportsSearch: boolean };
type Entry = {
  source: Source;
  headings: SearchHeading[];
  passages: Passage[];
  fingerprint: string;
  vectors: (Float32Array | null)[];
  loaded: boolean;
  lastAttempt: number;
};

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const GENERIC_HEADINGS = new Set([
  '前言', '引言', '导言', '小结', '总结', '结语',
  '参考资料', '参考文献', '延伸阅读', '扩展阅读', '相关阅读', '参考资料与延伸阅读', '系列导航',
  '练习题', '练习', '自测', '进阶思考', '问题回顾与参考答案', '阅读本文能够学到什么',
  'summary', 'conclusion', 'references', 'further reading',
]);
const READING_PROMPT = /^(?:读完这篇(?:文章)?你能带走什么|带着(?:这些|以下|下列)问题阅读(?:本文|这篇文章)?)$/;
const CONTEXTUAL_HEADING = /^(?:常见问题|faq)[。！!：:？?]*$/i;
const SUPPORTING_MATERIAL = /^(?:(?:(?:全|本|当前|文章)\s*)?(?:(?:系列|专题|文章)\s*)?(?:导航|目录)(?:[\s：:（(]|$)|阅读本文能够学到什么$|参考(?:资料|文献)|(?:延伸|扩展|相关)阅读|references\b|further reading\b)/i;
const BODY_BLOCKS = [
  'address', 'article', 'aside', 'blockquote', 'br', 'caption', 'dd', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr',
  'li', 'main', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
];
const BODY_ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };
const PASSAGE_LENGTH = 1200;
const MIN_SIMILARITY = 0.62;

export function normalizeSearchText(raw: string): string {
  return String(raw ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

function headingName(text: string): string {
  return text.replace(/^(?:第[一二三四五六七八九十\d]+[章节部分]\s*[:：、]?\s*|[一二三四五六七八九十]+[、.．]\s*|\d+(?:[.．]\d+)*(?:[.．、)\s]+))/, '').trim();
}

function passageTexts(content: string): string[] {
  const html = sanitizeHtml(content, {
    allowedTags: BODY_BLOCKS,
    allowedAttributes: {},
    nonTextTags: ['script', 'style', 'template', 'noscript', 'iframe', 'textarea', 'option', 'xmp'],
  });
  const blocks = html.replace(/<[^>]+>/g, '\n')
    .replace(/&(?:amp|lt|gt);/g, entity => BODY_ENTITIES[entity])
    .split(/\n+/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const texts: string[] = [];
  let text = '';
  for (const block of blocks) {
    if (text && text.length + block.length + 1 > PASSAGE_LENGTH) {
      texts.push(text);
      text = '';
    }
    if (block.length > PASSAGE_LENGTH) {
      // 长段落按句界切分，超长的单行代码按长度切分。
      let rest = block;
      while (rest.length > PASSAGE_LENGTH) {
        const prefix = rest.slice(0, PASSAGE_LENGTH);
        const boundary = Math.max(prefix.lastIndexOf('。'), prefix.lastIndexOf('；'), prefix.lastIndexOf(' ')) + 1;
        const end = boundary > PASSAGE_LENGTH * 0.7 ? boundary : PASSAGE_LENGTH;
        texts.push(rest.slice(0, end).trim());
        rest = rest.slice(end).trimStart();
      }
      text = rest;
    } else {
      text = text ? text + ' ' + block : block;
    }
  }
  if (text) texts.push(text);
  return texts;
}

function indexArticle({ content }: Source) {
  const headings: SearchHeading[] = [];
  const passages: Passage[] = [];
  const ancestors: string[] = [];
  const supportingMaterial: boolean[] = [];
  const seen = new Set<string>();
  let bodyStart = 0;
  let heading: SearchHeading | undefined;
  let supportsSearch = true;
  const append = (end: number) => {
    for (const input of passageTexts(content.slice(bodyStart, end))) {
      const text = normalizeSearchText(input).trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      passages.push({ heading, input, text, supportsSearch });
    }
  };
  for (const { id, text, level, start, bodyStart: nextStart } of readArticleHeadings(content)) {
    append(start);
    bodyStart = nextStart;
    const name = headingName(text);
    const label = name.toLowerCase().replace(/[。！!：:？?]+$/, '');
    ancestors.length = level - 1;
    supportingMaterial.length = level - 1;
    supportsSearch = !supportingMaterial.some(Boolean) && !READING_PROMPT.test(label) && !SUPPORTING_MATERIAL.test(label);
    supportingMaterial.push(!supportsSearch);
    const meaningful = /[\p{L}\p{N}]/u.test(name)
      && !GENERIC_HEADINGS.has(label)
      && !READING_PROMPT.test(label)
      && (!CONTEXTUAL_HEADING.test(name) || ancestors.some(Boolean));
    heading = level > 1 ? { id, text } : undefined;
    if (meaningful && heading && supportsSearch) headings.push(heading);
    ancestors.push(meaningful ? name : '');
  }
  append(content.length);
  return { headings, passages };
}

function unitVector(vector: number[] | null | undefined): Float32Array | null {
  if (!vector?.length) return null;
  const length = Math.hypot(...vector);
  return length > 0 && Number.isFinite(length) ? Float32Array.from(vector, n => n / length) : null;
}

function similarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

@Injectable()
export class ChapterSearchService implements OnModuleDestroy {
  private readonly logger = new Logger(ChapterSearchService.name);
  private readonly directory = resolve(__dirname, '../../../.cache/chapter-search');
  private entries = new Map<number, Entry>();
  private readyEntries = new Set<Entry>();
  private running = false;
  private stopped = false;
  private retry?: NodeJS.Timeout;
  private cacheWarningLogged = false;

  constructor(private readonly embedding: EmbeddingService) {}

  prepare(posts: Source[]) {
    const entries = new Map<number, Entry>();
    for (const post of posts) {
      const existing = this.entries.get(post.id);
      if (existing?.source.title === post.title && existing.source.content === post.content) {
        entries.set(post.id, existing);
        continue;
      }
      const { headings, passages } = indexArticle(post);
      const fingerprint = createHash('sha256')
        .update(JSON.stringify(['body', this.embedding.cacheNamespace, passages.map(passage => passage.input)]))
        .digest('hex');
      if (existing?.fingerprint === fingerprint) {
        existing.source = post;
        existing.headings = headings;
        existing.passages = passages;
        entries.set(post.id, existing);
        continue;
      }
      entries.set(post.id, {
        source: post, headings, passages, fingerprint, vectors: passages.map(() => null), loaded: false, lastAttempt: 0,
      });
    }
    this.entries = entries;
    this.readyEntries = new Set([...entries.values()].filter(entry => entry.vectors.some(Boolean)));
    this.schedule();
  }

  findHeading(postId: number, matchesQuery: (text: string) => boolean): SearchHeading | undefined {
    return this.entries.get(postId)?.headings.find(heading => matchesQuery(heading.text));
  }

  async rank(query: string, candidates: { id: number }[], matchBodyText: boolean) {
    const matches = new Map<number, { similarity: number; relevance: number; heading?: SearchHeading }>();
    const entries = this.entries;
    const queryVector = candidates.some(({ id }) => this.readyEntries.has(entries.get(id)))
      ? unitVector((await this.embedding.embedMany([query], 2_000))[0])
      : null;

    for (const { id } of candidates) {
      const entry = entries.get(id);
      if (!entry) continue;
      let bestSimilarity = 0;
      let strongest = 0;
      let heading: SearchHeading | undefined;
      const scores: number[] = [];
      for (let i = 0; i < entry.passages.length; i++) {
        const passage = entry.passages[i];
        if (!passage.supportsSearch) continue;
        const vector = entry.vectors[i];
        const cos = queryVector && vector ? similarity(queryVector, vector) : 0;
        bestSimilarity = Math.max(bestSimilarity, cos);
        const exact = matchBodyText && passage.text.includes(query);
        if (!exact && cos < MIN_SIMILARITY) continue;
        const strength = Math.max(cos, exact ? 0.64 : 0);
        scores.push(strength);
        if (strength > strongest || (strength === strongest && !heading)) {
          strongest = strength;
          heading = passage.heading;
        }
      }
      // 主要依据最相关的片段，另给最多两个相关片段加分，避免长文靠篇幅取胜。
      scores.sort((a, b) => b - a);
      if (bestSimilarity > 0 || strongest > 0) {
        const relevance = strongest + (scores[1] ?? 0) * 0.14 + (scores[2] ?? 0) * 0.08;
        matches.set(id, { similarity: bestSimilarity, relevance, heading });
      }
    }
    return { matches, available: Boolean(queryVector) };
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
  }

  private schedule(delay = 0) {
    if (!this.embedding.enabled || this.stopped || this.running || this.retry) return;
    if (![...this.entries.values()].some(entry => entry.vectors.includes(null))) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      this.running = true;
      void this.build()
        .catch(error => this.logger.warn('章节向量更新失败：' + error.message))
        .finally(() => {
          this.running = false;
          this.schedule(30_000);
        });
    }, delay);
    this.retry.unref();
  }

  private async build() {
    const entries = [...this.entries.values()];
    for (const entry of entries) {
      if (this.stopped) return;
      if (entry.loaded || this.entries.get(entry.source.id) !== entry) continue;
      await this.restore(entry);
      entry.loaded = true;
    }

    entries.sort((a, b) => a.lastAttempt - b.lastAttempt || b.source.id - a.source.id);
    for (const entry of entries) {
      if (this.stopped) return;
      if (this.entries.get(entry.source.id) !== entry) continue;
      const missing = entry.passages.map((passage, index) => ({ passage, index }))
        .filter(({ index }) => entry.vectors[index] === null);
      if (missing.length === 0) continue;

      entry.lastAttempt = Date.now();
      const vectors = await this.embedding.embedMany(missing.map(({ passage }) => passage.input));
      if (this.stopped || this.entries.get(entry.source.id) !== entry) continue;
      let updated = false;
      missing.forEach(({ index }, i) => {
        const vector = unitVector(vectors[i]);
        if (!vector) return;
        entry.vectors[index] = vector;
        updated = true;
      });
      if (updated) {
        this.readyEntries.add(entry);
        await this.save(entry);
      }
      // 服务商不可用时延后继续，避免循环请求整站。
      if (entry.vectors.includes(null)) return;
    }
  }

  private file(entry: Entry) {
    return join(this.directory, entry.source.id + '.json.gz');
  }

  private async restore(entry: Entry) {
    try {
      const encoded = await readFile(this.file(entry));
      const cached = JSON.parse((await decompress(encoded)).toString('utf8'));
      if (cached.fingerprint !== entry.fingerprint || cached.vectors?.length !== entry.passages.length) return;
      if (this.entries.get(entry.source.id) !== entry) return;
      entry.vectors = cached.vectors.map(unitVector);
      if (entry.vectors.some(Boolean)) this.readyEntries.add(entry);
    } catch {
      // 缓存缺失或不可读时重新生成。
    }
  }

  private async save(entry: Entry) {
    const file = this.file(entry);
    const temp = file + '.' + randomUUID();
    try {
      await mkdir(this.directory, { recursive: true });
      const vectors = entry.vectors.map(vector => vector && Array.from(vector));
      const encoded = await compress(JSON.stringify({ fingerprint: entry.fingerprint, vectors }));
      await writeFile(temp, encoded);
      await rename(temp, file);
    } catch (error) {
      if (!this.cacheWarningLogged) {
        this.logger.warn('无法保存章节向量缓存：' + error.message);
        this.cacheWarningLogged = true;
      }
      await rm(temp, { force: true }).catch(() => {});
    }
  }
}
