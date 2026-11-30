import { Module } from '@nestjs/common';
import { PostsController } from './posts.controller';
import { PostsService } from './posts.service';
import { AiService } from './ai.service';
import { EmbeddingService } from './embedding.service';
import { ChapterSearchService } from './chapter-search.service';

@Module({
  controllers: [PostsController],
  providers: [PostsService, AiService, EmbeddingService, ChapterSearchService],
})
export class PostsModule {}
