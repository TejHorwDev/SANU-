import dotenv from 'dotenv';
import { z } from 'zod';

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
};

const snowflakeSchema = z
  .string()
  .trim()
  .regex(/^\d{17,20}$/, 'Must be a valid Discord snowflake ID (17-20 digits)');

export const envSchema = z.object({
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
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'production', 'test']).default('development'),
  ),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  ),
});

export type EnvConfig = z.infer<typeof envSchema>;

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
  return result.data;
}

/**
 * Load `.env` from disk and validate `process.env`.
 */
export function loadEnv(): EnvConfig {
  dotenv.config({ quiet: true });
  return parseEnv(process.env);
}
