import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;

/** Rust-free Prisma client over the `pg` driver adapter (no native engine binary to ship). */
export function createPrisma(connectionString: string, verbose = false): Db {
  const adapter = new PrismaPg({ connectionString, max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  return new PrismaClient({ adapter, log: verbose ? ['warn', 'error'] : ['error'] });
}
