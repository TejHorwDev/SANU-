import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { logger } from '../utils/logger.js';
import { ensureSchema } from './migrate.js';
import * as schema from './schema.js';

export type BotDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DatabaseHandle {
  readonly db: BotDatabase;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Determine TLS settings and normalize connection query flags to avoid pg v8 sslmode warnings.
 */
export function resolvePostgresSslConfig(databaseUrl: string): {
  connectionString: string;
  ssl: false | { rejectUnauthorized: false };
} {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    return { connectionString: databaseUrl, ssl: false };
  }

  const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
  if (sslMode === 'disable') {
    return { connectionString: databaseUrl, ssl: false };
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (isLocal && sslMode !== 'require' && sslMode !== 'verify-full') {
    return { connectionString: databaseUrl, ssl: false };
  }

  if (
    (sslMode === 'prefer' || sslMode === 'require' || sslMode === 'verify-ca') &&
    !parsed.searchParams.has('uselibpqcompat')
  ) {
    parsed.searchParams.set('uselibpqcompat', 'true');
  }

  return {
    connectionString: parsed.toString(),
    ssl: { rejectUnauthorized: false },
  };
}

/**
 * Backwards-compatible helper returning the resolved SSL option.
 */
export function resolvePostgresSsl(databaseUrl: string): false | { rejectUnauthorized: false } {
  return resolvePostgresSslConfig(databaseUrl).ssl;
}

/**
 * Connect to PostgreSQL (Supabase, Neon, or local Postgres) and ensure tables exist.
 */
export async function createPostgresDatabase(databaseUrl: string): Promise<DatabaseHandle> {
  const { connectionString, ssl } = resolvePostgresSslConfig(databaseUrl);
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl,
  });

  pool.on('error', (error) => {
    logger.error('Database', 'Unexpected PostgreSQL pool error', error);
  });

  const db = drizzle(pool, { schema }) as unknown as BotDatabase;

  await db.execute(sql.raw('SELECT 1'));
  await ensureSchema(db);
  logger.info('Database', 'Connected to PostgreSQL and verified schema.');

  return {
    db,
    async ping() {
      try {
        await db.execute(sql.raw('SELECT 1'));
        return true;
      } catch (error) {
        logger.warn('Database', 'PostgreSQL health ping failed', error);
        return false;
      }
    },
    async close() {
      await pool.end();
      logger.info('Database', 'PostgreSQL connection pool closed.');
    },
  };
}
