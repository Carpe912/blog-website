import type { PrismaClient } from '@prisma/client';

export function patchPostAnnotations(prisma: PrismaClient) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(72731, 2)`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS "PostAnnotation" (
        "id" UUID PRIMARY KEY,
        "postId" INTEGER NOT NULL REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "start" INTEGER NOT NULL,
        "quote" TEXT NOT NULL,
        "prefix" TEXT NOT NULL,
        "suffix" TEXT NOT NULL,
        "content" TEXT NOT NULL,
        "revision" INTEGER NOT NULL DEFAULT 1,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL
      )
    `;
    await tx.$executeRaw`
      CREATE INDEX IF NOT EXISTS "PostAnnotation_postId_createdAt_idx"
      ON "PostAnnotation"("postId", "createdAt")
    `;
  });
}
