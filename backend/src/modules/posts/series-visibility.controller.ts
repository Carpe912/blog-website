import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { AdminGuard } from '../../common/guards/admin.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { SeriesPostOrderQuery } from './dto/series-post-order.dto';
import { inferLegacyCatalog, readCatalogHeader, type ArticleCatalog } from './article-catalog';

class VisibilityDto extends SeriesPostOrderQuery {
  @IsBoolean()
  restricted: boolean;
}

@Controller('series-visibility')
@UseGuards(AdminGuard)
export class SeriesVisibilityController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list() {
    const [rules, posts] = await Promise.all([
      this.db.restrictedSeries.findMany(),
      this.db.post.findMany({
        select: { series: true, memberships: true, slug: true, content: true },
      }),
    ]);
    const restricted = new Set(rules.map(rule => rule.series));
    // 保留暂时没有文章的规则，方便管理员主动解除限制。
    const counts = new Map(rules.map(rule => [rule.series, 0]));
    for (const post of posts) {
      const entries = post.memberships as unknown as ArticleCatalog[];
      const names = new Set([post.series, ...entries.map(entry => entry.series)]);
      if (!entries.length) names.add(inferLegacyCatalog(post.slug, readCatalogHeader(post.content)).series);
      for (const name of names) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts].map(([series, count]) => ({ series, count, restricted: restricted.has(series) }))
      .sort((a, b) => a.series.localeCompare(b.series, 'zh-CN'));
  }

  @Put()
  async save(@Body() { series, restricted }: VisibilityDto) {
    if (restricted) {
      await this.db.restrictedSeries.upsert({ where: { series }, create: { series }, update: {} });
    } else {
      await this.db.restrictedSeries.deleteMany({ where: { series } });
    }
    return { series, restricted };
  }
}
