import { Access, SeriesAccess, SeriesAccessGuard } from './series-access';
import { SeriesPostOrderQuery, UpdateSeriesPostOrderDto } from './dto/series-post-order.dto';
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  Header,
  Query,
  Req,
  UseGuards,
  ParseIntPipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { AdminGuard, requireAdminSession } from '../../common/guards/admin.guard';
import { PostsService } from './posts.service';
import { CreatePostDto } from './dto/create-post.dto';
import { UpdatePostDto } from './dto/update-post.dto';
import { QueryPostDto } from './dto/query-post.dto';
import { UpdateArchiveSeriesOrderDto } from './dto/update-archive-series-order.dto';

@Controller('posts')
@UseGuards(SeriesAccessGuard)
export class PostsController {
  constructor(private readonly postsService: PostsService) {}

  @Get()
  findAll(@Access() access: SeriesAccess, @Query() query: QueryPostDto) {
    return this.postsService.findAll(query, access);
  }

  @Get('slug/:slug')
  findBySlug(@Access() access: SeriesAccess, @Param('slug') slug: string) {
    return this.postsService.findBySlug(slug, access);
  }

  @Get('slug/:slug/adjacent')
  findAdjacentBySlug(@Access() access: SeriesAccess, @Param('slug') slug: string) {
    return this.postsService.findAdjacentBySlug(slug, access);
  }

  @Get('slug/:slug/related')
  findRelatedBySlug(@Access() access: SeriesAccess, @Param('slug') slug: string) {
    return this.postsService.findRelatedBySlug(slug, access);
  }

  // 注意：必须放在 @Get(':id') 之前，否则 search 会被当成 id 解析
  @Get('search')
  search(
    @Access() access: SeriesAccess,
    @Query('q') q: string,
    @Query('limit') limit?: string,
    @Query('postIds') postIds?: string,
    @Query('page') page?: string,
    @Query('listed') listed?: string,
  ) {
    const scope = postIds === undefined
      ? undefined
      : new Set(String(postIds).split(',', 1000).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0));
    const size = Number(limit);
    const pageNumber = Number(page);
    return this.postsService.searchByQuery(
      q ?? '', access,
      Number.isSafeInteger(size) && size > 0 ? Math.min(size, 50) : 20,
      scope,
      Number.isSafeInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1,
      listed === 'true',
    );
  }

  @Get('association-options')
  @UseGuards(AdminGuard)
  @Header('Cache-Control', 'private, no-store')
  associationOptions() {
    return this.postsService.findAssociationOptions();
  }

  @Get('series-post-order')
  @Header('Cache-Control', 'no-store')
  seriesPostOrder(@Access() access: SeriesAccess, @Query() { series }: SeriesPostOrderQuery) {
    return this.postsService.getSeriesPostOrder(series, access);
  }

  @Put('series-post-order')
  updateSeriesPostOrder(@Access() access: SeriesAccess, @Req() request: Request, @Body() dto: UpdateSeriesPostOrderDto) {
    // MCP 专用凭据只对这个排序接口生效。
    const token = process.env.BLOG_ORDER_TOKEN?.trim();
    if (!token || request.headers.authorization !== `Bearer ${token}`) requireAdminSession(request);
    dto.postIds.forEach(id => access.check(id));
    return this.postsService.updateSeriesPostOrder(dto);
  }

  @Get('archive-series-order')
  @Header('Cache-Control', 'no-store')
  archiveSeriesOrder(@Access() access: SeriesAccess) {
    return this.postsService.getArchiveSeriesOrder(access);
  }

  @Put('archive-series-order')
  @UseGuards(AdminGuard)
  updateArchiveSeriesOrder(@Body() dto: UpdateArchiveSeriesOrderDto) {
    return this.postsService.updateArchiveSeriesOrder(dto);
  }

  @Get(':id/association-settings')
  @UseGuards(AdminGuard)
  @Header('Cache-Control', 'private, no-store')
  associationSettings(@Param('id', ParseIntPipe) id: number) {
    return this.postsService.findAssociationSettings(id);
  }

  @Get(':id/associations')
  associations(@Access() access: SeriesAccess, @Param('id', ParseIntPipe) id: number) {
    return this.postsService.findAssociations(id, access);
  }

  @Get(':id')
  findOne(@Access() access: SeriesAccess, @Param('id', ParseIntPipe) id: number) {
    return this.postsService.findOne(id, access);
  }

  @Post()
  create(@Body() dto: CreatePostDto, @Req() request: Request) {
    if (dto.listed !== undefined || dto.associatedPostIds !== undefined) requireAdminSession(request);
    return this.postsService.create(dto);
  }

  @Patch(':id')
  update(@Access() access: SeriesAccess, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePostDto, @Req() request: Request) {
    if (dto.listed !== undefined || dto.associatedPostIds !== undefined) requireAdminSession(request);
    access.check(id);
    return this.postsService.update(id, dto);
  }

  @Post(':id/refresh-keywords')
  refreshKeywords(@Access() access: SeriesAccess, @Param('id', ParseIntPipe) id: number) {
    access.check(id);
    return this.postsService.refreshKeywords(id);
  }

  // 标签由正文自动生成，参数里没有标签字段
  @Post(':id/refresh-tags')
  refreshTags(@Access() access: SeriesAccess, @Param('id', ParseIntPipe) id: number) {
    access.check(id);
    return this.postsService.refreshTags(id);
  }

  // 给存量文章批量补标签（逐篇调用模型，limit 默认 50）
  @Post('backfill-tags')
  @UseGuards(AdminGuard)
  backfillTags(@Query('limit') limit?: string) {
    return this.postsService.backfillTags(Number(limit) || 50);
  }

  // 重建标签体系：按全部文章重生成词表并逐篇重打标签
  // dryRun=true 只返回模型提议的词表，不写库
  @Post('rebuild-tags')
  @UseGuards(AdminGuard)
  rebuildTags(@Query('dryRun') dryRun?: string) {
    return this.postsService.rebuildTags(dryRun === 'true' || dryRun === '1');
  }

  // 手动复审词表：有变化才全量重打。
  @Post('review-tags')
  @UseGuards(AdminGuard)
  reviewTags() {
    return this.postsService.reviewVocabulary();
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Access() access: SeriesAccess, @Param('id', ParseIntPipe) id: number) {
    access.check(id);
    return this.postsService.remove(id);
  }
}
