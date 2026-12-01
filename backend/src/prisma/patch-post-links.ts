import type { PrismaClient } from '@prisma/client';

export function patchPostLinks(prisma: PrismaClient) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(72731, 3)`;
    await tx.$executeRaw`ALTER TABLE "Post" ADD COLUMN IF NOT EXISTS "listed" BOOLEAN NOT NULL DEFAULT true`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS "PostLink" (
        "sourceId" INTEGER NOT NULL REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "targetId" INTEGER NOT NULL REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        PRIMARY KEY ("sourceId", "targetId"),
        CONSTRAINT "PostLink_different_posts" CHECK ("sourceId" <> "targetId")
      )
    `;
    await tx.$executeRaw`CREATE INDEX IF NOT EXISTS "PostLink_targetId_idx" ON "PostLink"("targetId")`;
  });
}
