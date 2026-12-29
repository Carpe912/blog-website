import {
  CanActivate, createParamDecorator, ExecutionContext, Injectable, NotFoundException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { hasAdminSession } from '../../common/guards/admin.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { inferLegacyCatalog, readCatalogHeader, type ArticleCatalog } from './article-catalog';

export class SeriesAccess {
  readonly hidden: Set<number>;
  constructor(readonly restricted: Set<string>, ids: number[]) {
    this.hidden = new Set(ids);
  }

  get where() {
    return this.hidden.size ? { id: { notIn: [...this.hidden] } } : {};
  }

  check(id: number) {
    if (this.hidden.has(id)) throw new NotFoundException('文章不存在');
  }

  // 搜索语料跨请求复用，不能原地修改，也要检查缓存里的旧归属。
  visible(post: { id: number; series?: string; memberships?: ArticleCatalog[]; slug: string; content?: string }) {
    if (!this.restricted.size) return true;
    if (this.hidden.has(post.id) || this.restricted.has(post.series)) return false;
    const memberships = post.memberships?.length ? post.memberships
      : [inferLegacyCatalog(post.slug, readCatalogHeader(post.content ?? ''))];
    return !memberships.some(entry => this.restricted.has(entry.series));
  }
}

type ReaderRequest = Request & { access: SeriesAccess };
export const Access = createParamDecorator((_, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<ReaderRequest>().access);

@Injectable()
export class SeriesAccessGuard implements CanActivate {
  constructor(private readonly db: PrismaService) {}

  async canActivate(ctx: ExecutionContext) {
    const http = ctx.switchToHttp();
    http.getResponse<Response>().setHeader('Cache-Control', 'private, no-store');
    const request = http.getRequest<ReaderRequest>();
    const rules = hasAdminSession(request) ? [] : await this.db.restrictedSeries.findMany();
    const names = rules.map(rule => rule.series);
    const restricted = new Set(names);
    const ids: number[] = [];
    if (names.length) {
      // 只为尚未录入归属的旧文读取正文，其余由数据库按主系列和所有附加系列筛选。
      const [matches, legacy] = await Promise.all([
        this.db.post.findMany({
          where: { OR: [
            { series: { in: names } },
            ...names.map(series => ({ memberships: { array_contains: [{ series }] } })),
          ] },
          select: { id: true },
        }),
        this.db.post.findMany({
          where: { memberships: { equals: [] } },
          select: { id: true, slug: true, content: true },
        }),
      ]);
      ids.push(...matches.map(post => post.id));
      for (const post of legacy) {
        if (restricted.has(inferLegacyCatalog(post.slug, readCatalogHeader(post.content)).series)) ids.push(post.id);
      }
    }
    request.access = new SeriesAccess(restricted, ids);
    return true;
  }
}
