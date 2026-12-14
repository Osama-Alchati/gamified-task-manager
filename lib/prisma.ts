import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  __questlinePrisma?: PrismaClient;
};

export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  return Boolean(url && url.length > 0);
}

export function getPrismaClient(): PrismaClient | null {
  if (!isDatabaseConfigured()) {
    return null;
  }
  if (!globalForPrisma.__questlinePrisma) {
    globalForPrisma.__questlinePrisma = new PrismaClient();
  }
  return globalForPrisma.__questlinePrisma;
}
