/** A normalized PostHog capture request produced by an event mapper. */
export interface CaptureInput {
  distinctId: string
  event: string
  properties?: Record<string, unknown>
  /** Person properties to set on the user profile ($set). */
  $set?: Record<string, unknown>
}

/** Safely read a string field from an unknown object. */
export function str(obj: unknown, key: string): string | undefined {
  if (obj && typeof obj === 'object' && key in obj) {
    const v = (obj as Record<string, unknown>)[key]
    return typeof v === 'string' ? v : undefined
  }
  return undefined
}

/** Safely read a number field from an unknown object. */
export function num(obj: unknown, key: string): number | undefined {
  if (obj && typeof obj === 'object' && key in obj) {
    const v = (obj as Record<string, unknown>)[key]
    return typeof v === 'number' ? v : undefined
  }
  return undefined
}

/** Drop undefined values so we don't $set nulls over real data. */
export function compact(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== ''))
}
