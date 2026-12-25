import pino from 'pino';

const logger = pino({ level: process.env.LOG_LEVEL ?? 'info' });

export function createLogger(module: string) {
  const child = logger.child({ module });
  return {
    info: (msg: string, data?: Record<string, unknown>) => child.info(data, msg),
    warn: (msg: string, data?: Record<string, unknown>) => child.warn(data, msg),
    error: (msg: string, data?: Record<string, unknown>) => child.error(data, msg),
    debug: (msg: string, data?: Record<string, unknown>) => child.debug(data, msg),
  };
}

export { logger };
