import { z } from 'zod'

/**
 * Parsed, validated environment. Secrets are optional so the service can boot
 * for local dev / tests; routes that need a missing secret fail closed (503).
 */
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  POSTHOG_HOST: z.string().url().default('https://us.i.posthog.com'),
  POSTHOG_PROJECT_API_KEY: z.string().default(''),

  CLERK_WEBHOOK_SECRET: z.string().default(''),
  // Clerk backend API key — enables the email fallback for identity resolution.
  CLERK_SECRET_KEY: z.string().default(''),

  STRIPE_WEBHOOK_SECRET: z.string().default(''),
  STRIPE_SECRET_KEY: z.string().default(''),

  REDIS_URL: z.string().default(''),
  IDEMPOTENCY_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 7),

  // Dead-letter queue cap (entries kept for inspection/replay).
  DLQ_MAX: z.coerce.number().int().positive().default(1000),
  // If set, guards GET /admin/dlq. If empty, the endpoint is disabled.
  ADMIN_TOKEN: z.string().default(''),
})

export type Config = z.infer<typeof schema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid configuration:\n${issues}`)
  }
  return parsed.data
}

export const config = loadConfig()
