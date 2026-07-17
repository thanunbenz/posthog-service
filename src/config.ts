import { z } from 'zod'

/**
 * Parsed, validated environment. Secrets are optional so the service can boot
 * for local dev / tests; routes that need a missing secret fail closed (503).
 */
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Resolved from the PRD §6.5 names by normalizeEnv() below.
  POSTHOG_HOST: z.string().url().default('https://us.i.posthog.com'),
  POSTHOG_PROJECT_API_KEY: z.string().default(''),

  // Query API (HogQL) — read-only. Used by scripts/verify-attribution.mjs and
  // anything that reads data back out of PostHog. Server-only: never expose.
  POSTHOG_QUERY_KEY: z.string().default(''),
  POSTHOG_QUERY_HOST: z.string().default('https://us.posthog.com'),
  POSTHOG_PROJECT_ID: z.string().default(''),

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

/**
 * The PRD (§6.5) fixes the env-var names for the whole pipeline, and prod wires
 * them through Dockerfile ARG/ENV + CI + build-args + GitHub Environment — miss
 * one link and you ship an empty string. So the PRD names are authoritative here
 * and the forwarder's original names stay as a fallback.
 *
 * This service is server-side, so the server key wins over the browser key:
 *   POSTHOG_SERVER_KEY  >  POSTHOG_PROJECT_API_KEY (legacy)  >  NEXT_PUBLIC_POSTHOG_KEY
 *
 * `|| undefined` (not `|| ''`) matters: an empty string would defeat zod's
 * .default() and, for the URL field, fail validation.
 */
function normalizeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...env,
    POSTHOG_HOST:
      env.POSTHOG_SERVER_HOST || env.POSTHOG_HOST || env.NEXT_PUBLIC_POSTHOG_HOST || undefined,
    POSTHOG_PROJECT_API_KEY:
      env.POSTHOG_SERVER_KEY || env.POSTHOG_PROJECT_API_KEY || env.NEXT_PUBLIC_POSTHOG_KEY || undefined,
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(normalizeEnv(env))
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid configuration:\n${issues}`)
  }
  return parsed.data
}

export const config = loadConfig()
