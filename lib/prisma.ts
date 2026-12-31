import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  __questlinePrisma?: PrismaClient;
  __questlinePrismaUrl?: string;
};

export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  return Boolean(url && url.length > 0);
}

export function getPrismaClient(): PrismaClient | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    return null;
  }
  if (!globalForPrisma.__questlinePrisma || globalForPrisma.__questlinePrismaUrl !== url) {
    globalForPrisma.__questlinePrisma = new PrismaClient({
      datasources: { db: { url } },
    });
    globalForPrisma.__questlinePrismaUrl = url;
  }
  return globalForPrisma.__questlinePrisma;
}
