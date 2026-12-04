import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

describe('parseEnv', () => {
  const baseEnv = {
    DISCORD_TOKEN: 'real-bot-token-value',
    DISCORD_CLIENT_ID: '123456789012345678',
  };

  it('parses required fields with defaults and treats empty optional values as undefined', () => {
    const parsed = parseEnv({
      ...baseEnv,
      DISCORD_GUILD_ID: '   ',
      DATABASE_URL: '',
      BOT_OWNER_IDS: '  ',
      PORT: '',
      ENABLE_HEALTH_SERVER: '',
      NODE_ENV: '',
      LOG_LEVEL: '',
    });

    expect(parsed).toEqual({
      DISCORD_TOKEN: 'real-bot-token-value',
      DISCORD_CLIENT_ID: '123456789012345678',
      DISCORD_GUILD_ID: undefined,
      DATABASE_URL: undefined,
      BOT_OWNER_IDS: [],
      PORT: 3000,
      ENABLE_HEALTH_SERVER: false,
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
    });
  });

  it('parses Supabase/Neon DATABASE_URL, BOT_OWNER_IDS, PORT, and production health defaults', () => {
    const parsed = parseEnv({
      ...baseEnv,
      DISCORD_GUILD_ID: '987654321098765432',
      DATABASE_URL: 'postgresql://postgres:secret@ep-cool.neon.tech/neondb?sslmode=require',
      BOT_OWNER_IDS: '111111111111111111, 222222222222222222',
      PORT: '8080',
      NODE_ENV: 'production',
      LOG_LEVEL: 'debug',
    });

    expect(parsed.DISCORD_GUILD_ID).toBe('987654321098765432');
    expect(parsed.DATABASE_URL).toContain('neon.tech');
    expect(parsed.BOT_OWNER_IDS).toEqual(['111111111111111111', '222222222222222222']);
    expect(parsed.PORT).toBe(8080);
    expect(parsed.ENABLE_HEALTH_SERVER).toBe(true);
    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.LOG_LEVEL).toBe('debug');
  });

  it('requires DATABASE_URL in production and rejects invalid DB URLs or placeholders', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
      }),
    ).toThrow(/DATABASE_URL is required when NODE_ENV=production/);

    expect(() =>
      parseEnv({
        ...baseEnv,
        DATABASE_URL: 'mysql://localhost/db',
      }),
    ).toThrow(/postgres:\/\//);

    expect(() =>
      parseEnv({
        ...baseEnv,
        DATABASE_URL: 'postgresql://USER:PASSWORD@host:5432/postgres',
      }),
    ).toThrow(/placeholder/);
  });

  it('rejects placeholder bot token and invalid snowflake IDs', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        DISCORD_TOKEN: 'your_bot_token_here',
      }),
    ).toThrow(/placeholder/);

    expect(() =>
      parseEnv({
        ...baseEnv,
        DISCORD_TOKEN: '',
        DISCORD_CLIENT_ID: 'not-a-snowflake',
        DISCORD_GUILD_ID: 'abc',
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});
