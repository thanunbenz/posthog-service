import { PostHog } from 'posthog-node'
import { config } from '../config.js'
import { logger } from '../logger.js'

/**
 * Thin PostHog wrapper. When no project key is configured it runs disabled and
 * logs what *would* have been sent — so the pipeline is fully exercisable
 * before real credentials exist, without silently dropping data in production.
 */
class PostHogClient {
  private readonly client: PostHog | null

  constructor() {
    this.client = config.POSTHOG_PROJECT_API_KEY
      ? new PostHog(config.POSTHOG_PROJECT_API_KEY, {
          host: config.POSTHOG_HOST,
          // Webhook service: send promptly (small batches, short interval) so
          // events don't sit buffered; the SDK retries transient failures.
          flushAt: 20,
          flushInterval: 5000,
        })
      : null
    if (!this.client) {
      logger.warn('POSTHOG_PROJECT_API_KEY not set — PostHog disabled (events logged, not sent)')
    }
  }

  get enabled(): boolean {
    return this.client !== null
  }

  capture(event: {
    distinctId: string
    event: string
    properties?: Record<string, unknown>
    $set?: Record<string, unknown>
  }): void {
    if (!this.client) {
      logger.debug({ event: event.event, distinctId: event.distinctId }, 'posthog disabled — would capture')
      return
    }
    const { $set, properties, ...rest } = event
    this.client.capture({
      ...rest,
      properties: { ...properties, ...($set ? { $set } : {}) },
    })
  }

  async shutdown(): Promise<void> {
    await this.client?.shutdown()
  }
}

export const posthog = new PostHogClient()
