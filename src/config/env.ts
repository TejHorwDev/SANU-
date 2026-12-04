import dotenv from 'dotenv';
import { z } from 'zod';

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
};

const snowflakeRegex = /^\d{17,20}$/;
const snowflakeSchema = z
  .string()
  .trim()
  .regex(snowflakeRegex, 'Must be a valid Discord snowflake ID (17-20 digits)');

const databaseUrlSchema = z
  .string()
  .trim()
  .refine(
    (val) => val.startsWith('postgres://') || val.startsWith('postgresql://'),
    'DATABASE_URL must start with postgres:// or postgresql://',
  )
  .refine(
    (val) => !val.includes('USER:PASSWORD') && !val.includes('your_database_url'),
    'DATABASE_URL is still set to a placeholder value',
  );

const ownerIdsSchema = z.preprocess((value) => {
  if (typeof value !== 'string' || value.trim() === '') {
    return [];
  }
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}, z.array(snowflakeSchema));

const optionalBooleanSchema = z.preprocess((value) => {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  return value;
}, z.boolean().optional());

export const envSchema = z
  .object({
    DISCORD_TOKEN: z
      .string()
      .trim()
      .min(1, 'DISCORD_TOKEN is required')
      .refine(
        (val) => !val.toLowerCase().includes('your_bot_token'),
        'DISCORD_TOKEN is still set to the placeholder value in .env',
      ),
    DISCORD_CLIENT_ID: snowflakeSchema,
    DISCORD_GUILD_ID: z.preprocess(emptyToUndefined, snowflakeSchema.optional()),
    DATABASE_URL: z.preprocess(emptyToUndefined, databaseUrlSchema.optional()),
    BOT_OWNER_IDS: ownerIdsSchema,
    PORT: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(65535).default(3000),
    ),
    ENABLE_HEALTH_SERVER: optionalBooleanSchema,
    NODE_ENV: z.preprocess(
      emptyToUndefined,
      z.enum(['development', 'production', 'test']).default('development'),
    ),
    LOG_LEVEL: z.preprocess(
      emptyToUndefined,
      z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    ),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required when NODE_ENV=production',
      });
    }
  });

export type EnvConfig = Omit<z.infer<typeof envSchema>, 'ENABLE_HEALTH_SERVER'> & {
  readonly ENABLE_HEALTH_SERVER: boolean;
};

/**
 * Parse and validate an environment dictionary without side effects.
 */
export function parseEnv(rawEnv: Record<string, string | undefined>): EnvConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const key = issue.path.length > 0 ? issue.path.join('.') : 'env';
        return `- ${key}: ${issue.message}`;
      })
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const explicitPortProvided = Boolean(rawEnv.PORT && rawEnv.PORT.trim() !== '');
  const enableHealthServer =
    result.data.ENABLE_HEALTH_SERVER ??
    (result.data.NODE_ENV === 'production' || explicitPortProvided);

  return {
    ...result.data,
    ENABLE_HEALTH_SERVER: enableHealthServer,
  };
}

/**
 * Load `.env` from disk and validate `process.env`.
 */
export function loadEnv(): EnvConfig {
  dotenv.config({ quiet: true });
  return parseEnv(process.env);
}
