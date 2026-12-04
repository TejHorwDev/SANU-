export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function formatDetails(details?: unknown): string {
  if (details === undefined) {
    return '';
  }
  if (details instanceof Error) {
    return ` | ${details.stack ?? details.message}`;
  }
  if (typeof details === 'string') {
    return ` | ${details}`;
  }
  try {
    return ` | ${JSON.stringify(details)}`;
  } catch {
    return ` | ${String(details)}`;
  }
}

export class Logger {
  private minLevel: LogLevel;

  constructor(level: LogLevel = 'info') {
    this.minLevel = level;
  }

  setLevel(level: LogLevel): void {
    this.minLevel = level;
  }

  debug(scope: string, message: string, details?: unknown): void {
    this.log('debug', scope, message, details);
  }

  info(scope: string, message: string, details?: unknown): void {
    this.log('info', scope, message, details);
  }

  warn(scope: string, message: string, details?: unknown): void {
    this.log('warn', scope, message, details);
  }

  error(scope: string, message: string, details?: unknown): void {
    this.log('error', scope, message, details);
  }

  private log(level: LogLevel, scope: string, message: string, details?: unknown): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.minLevel]) {
      return;
    }

    const timestamp = new Date().toISOString();
    const line = `[${timestamp}] [${level.toUpperCase()}] [${scope}] ${message}${formatDetails(details)}`;

    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }
}

export const logger = new Logger((process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info');
