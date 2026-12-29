import type { PrismaClient } from '@prisma/client';

export const ARCHIVE_SERIES_ORDER_ID = 1;

export function patchArchiveSeriesOrder(prisma: PrismaClient) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(72731, 4)`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS "RestrictedSeries" (
        "series" VARCHAR(160) PRIMARY KEY
      )
    `
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS "SeriesPostOrder" (
        "series" VARCHAR(160) PRIMARY KEY,
        "postIds" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
        "revision" INTEGER NOT NULL DEFAULT 0
      )
    `;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS "ArchiveSeriesOrder" (
        "id" INTEGER PRIMARY KEY,
        "keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        "revision" INTEGER NOT NULL DEFAULT 0
      )
    `;
    await tx.$executeRaw`
      INSERT INTO "ArchiveSeriesOrder" ("id") VALUES (${ARCHIVE_SERIES_ORDER_ID})
      ON CONFLICT ("id") DO NOTHING
    `;
  });
}
