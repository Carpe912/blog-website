import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, Header,
  HttpCode, HttpStatus, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe,
  Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import sanitizeHtml = require('sanitize-html');
import { AdminGuard } from '../../common/guards/admin.guard';
import { PrismaService } from '../../prisma/prisma.service';

class AnnotationContentDto {
  @IsString()
  @MaxLength(65_536)
  content: string;
}

class CreateAnnotationDto extends AnnotationContentDto {
  @IsUUID('4')
  id: string;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  start: number;

  @IsString()
  @Matches(/\S/)
  @MaxLength(24_000)
  quote: string;

  @IsString()
  @MaxLength(64)
  prefix: string;

  @IsString()
  @MaxLength(64)
  suffix: string;
}

class UpdateAnnotationDto extends AnnotationContentDto {
  @IsInt()
  @Min(1)
  revision: number;
}

function cleanAnnotation(content: string) {
  const html = sanitizeHtml(content, {
    allowedTags: [
      'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark', 'code', 'pre',
      'ul', 'ol', 'li', 'blockquote', 'a',
    ],
    allowedAttributes: { a: ['href', 'target', 'rel'], ol: ['start'], code: ['class'] },
    allowedClasses: { code: ['language-*'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
    },
  });
  if (!sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;/gi, ' ').trim()) {
    throw new BadRequestException('请输入批注内容');
  }
  return html;
}

@Controller('posts/:postId/annotations')
@UseGuards(AdminGuard)
export class PostAnnotationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Param('postId', ParseIntPipe) postId: number) {
    return this.prisma.postAnnotation.findMany({
      where: { postId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  @Post()
  async create(@Param('postId', ParseIntPipe) postId: number, @Body() body: CreateAnnotationDto) {
    const { content, ...anchor } = body;
    try {
      await this.prisma.postAnnotation.createMany({
        data: { ...anchor, postId, content: cleanAnnotation(content) },
        skipDuplicates: true,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new NotFoundException('文章不存在');
      }
      throw error;
    }
    const note = await this.prisma.postAnnotation.findUnique({ where: { id: anchor.id, postId } });
    if (!note) throw new ConflictException('批注编号已被使用，请重新划选');
    return note;
  }

  @Patch(':id')
  async update(
    @Param('postId', ParseIntPipe) postId: number,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() { content, revision }: UpdateAnnotationDto,
  ) {
    try {
      return await this.prisma.postAnnotation.update({
        where: { id, postId, revision },
        data: { content: cleanAnnotation(content), revision: { increment: 1 } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('批注已在其他设备修改或删除，请重新打开后再试');
      }
      throw error;
    }
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('postId', ParseIntPipe) postId: number,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('revision', ParseIntPipe) revision: number,
  ) {
    const { count } = await this.prisma.postAnnotation.deleteMany({ where: { id, postId, revision } });
    if (count === 0) throw new ConflictException('批注已在其他设备修改或删除，请重新打开后再试');
  }
}
