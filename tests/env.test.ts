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
      NODE_ENV: '',
      LOG_LEVEL: '',
    });

    expect(parsed).toEqual({
      DISCORD_TOKEN: 'real-bot-token-value',
      DISCORD_CLIENT_ID: '123456789012345678',
      DISCORD_GUILD_ID: undefined,
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
    });
  });

  it('parses explicit optional fields', () => {
    const parsed = parseEnv({
      ...baseEnv,
      DISCORD_GUILD_ID: '987654321098765432',
      NODE_ENV: 'production',
      LOG_LEVEL: 'debug',
    });

    expect(parsed.DISCORD_GUILD_ID).toBe('987654321098765432');
    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.LOG_LEVEL).toBe('debug');
  });

  it('rejects placeholder bot token', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        DISCORD_TOKEN: 'your_bot_token_here',
      }),
    ).toThrow(/placeholder/);
  });

  it('rejects missing token and invalid client/guild snowflake IDs', () => {
    expect(() =>
      parseEnv({
        DISCORD_TOKEN: '',
        DISCORD_CLIENT_ID: 'not-a-snowflake',
        DISCORD_GUILD_ID: 'abc',
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});
