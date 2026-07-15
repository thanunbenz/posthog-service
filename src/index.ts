import { config } from './config.js'
import { logger } from './logger.js'
import { buildApp } from './server.js'
import { createStore } from './store/index.js'
import { posthog } from './lib/posthog.js'

const store = createStore()
const app = buildApp(store)

const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT, env: config.NODE_ENV }, 'forwarder listening')
})

/** Flush + close everything before exit so no events are lost on deploy/restart. */
let shuttingDown = false
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  logger.info({ signal }, 'shutting down')

  server.close(async () => {
    try {
      await posthog.shutdown()
      await store.close()
    } catch (err) {
      logger.error({ err }, 'error during shutdown')
    } finally {
      process.exit(0)
    }
  })

  // Hard cap so a hung connection can't block the deploy.
  setTimeout(() => process.exit(0), 10_000).unref()
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
