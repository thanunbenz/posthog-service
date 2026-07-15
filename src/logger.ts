import pino from 'pino'
import { config } from './config.js'

/**
 * Structured logger. Pretty-prints in dev, JSON in production (for log
 * aggregation). Never log full webhook bodies — they contain PII.
 */
export const logger = pino({
  level: config.LOG_LEVEL,
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["stripe-signature"]'],
    remove: true,
  },
  ...(config.NODE_ENV === 'development'
    ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } }
    : {}),
})
