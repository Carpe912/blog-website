import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { readArticleHeadings } from './article-headings';
import { EmbeddingService } from './embedding.service';

type Source = { id: number; title: string; content: string };
export type SearchHeading = { id: string; text: string };
type Section = { heading?: SearchHeading; input: string };
type Entry = {
  source: Source;
  sections: Section[];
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

function headingName(text: string): string {
  return text.replace(/^(?:第[一二三四五六七八九十\d]+[章节部分]\s*[:：、]?\s*|[一二三四五六七八九十]+[、.．]\s*|\d+(?:[.．]\d+)*(?:[.．、)\s]+))/, '').trim();
}

function makeSections({ title, content }: Source): Section[] {
  const sections: Section[] = [];
  const ancestors: string[] = [];
  for (const { id, text, level } of readArticleHeadings(content)) {
    const name = headingName(text);
    const label = name.toLowerCase().replace(/[。！!：:？?]+$/, '');
    ancestors.length = level - 1;
    const meaningful = /[\p{L}\p{N}]/u.test(name)
      && !GENERIC_HEADINGS.has(label)
      && !READING_PROMPT.test(label)
      && (!CONTEXTUAL_HEADING.test(name) || ancestors.some(Boolean));
    if (meaningful && level > 1) {
      const path = [...new Set([title.trim(), ...ancestors.filter(Boolean), name])];
      sections.push({ heading: { id, text }, input: path.join(' → ') });
    }
    ancestors.push(meaningful ? name : '');
  }
  return sections.length ? sections : [{ input: title.trim() }];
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
      const sections = makeSections(post);
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([this.embedding.cacheNamespace, sections.map(section => section.input)]))
        .digest('hex');
      if (existing?.fingerprint === fingerprint) {
        existing.source = post;
        existing.sections = sections;
        entries.set(post.id, existing);
        continue;
      }
      entries.set(post.id, {
        source: post, sections, fingerprint, vectors: sections.map(() => null), loaded: false, lastAttempt: 0,
      });
    }
    this.entries = entries;
    this.readyEntries = new Set([...entries.values()].filter(entry => entry.vectors.some(Boolean)));
    this.schedule();
  }

  findHeading(postId: number, matchesQuery: (text: string) => boolean): SearchHeading | undefined {
    return this.entries.get(postId)?.sections.find(({ heading }) => heading && matchesQuery(heading.text))?.heading;
  }

  async rank(query: string, candidates: { id: number }[]) {
    const matches = new Map<number, { score: number; heading?: SearchHeading }>();
    const entries = this.entries;
    if (!candidates.some(({ id }) => this.readyEntries.has(entries.get(id)))) {
      return { matches, available: false };
    }
    const [queryEmbedding] = await this.embedding.embedMany([query], 2_000);
    const queryVector = unitVector(queryEmbedding);
    if (!queryVector) return { matches, available: false };

    for (const { id } of candidates) {
      const entry = entries.get(id);
      if (!entry) continue;
      let score = 0;
      let heading: SearchHeading | undefined;
      for (let i = 0; i < entry.vectors.length; i++) {
        const vector = entry.vectors[i];
        if (!vector) continue;
        const candidate = similarity(queryVector, vector);
        if (candidate <= score) continue;
        score = candidate;
        heading = entry.sections[i].heading;
      }
      if (score > 0) matches.set(id, { score, heading });
    }
    return { matches, available: true };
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
      const missing = entry.sections.map((section, index) => ({ section, index }))
        .filter(({ index }) => entry.vectors[index] === null);
      if (missing.length === 0) continue;

      entry.lastAttempt = Date.now();
      const vectors = await this.embedding.embedMany(missing.map(({ section }) => section.input));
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
      if (cached.fingerprint !== entry.fingerprint || cached.vectors?.length !== entry.sections.length) return;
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
