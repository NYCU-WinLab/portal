import { SpanStatusCode, trace } from "@opentelemetry/api"
import { logs, SeverityNumber } from "@opentelemetry/api-logs"

const tracer = trace.getTracer("portal")
const logger = logs.getLogger("portal")

/** An error as a log record; a no-op until instrumentation registers. */
export function emitErrorLog(
  error: unknown,
  attributes: Record<string, string | number | boolean | undefined>
) {
  logger.emit({
    severityNumber: SeverityNumber.ERROR,
    severityText: "ERROR",
    body: error instanceof Error ? error.message : String(error),
    attributes: {
      ...attributes,
      "exception.type": error instanceof Error ? error.name : typeof error,
    },
  })
}

/**
 * Runs fn in a span: name, outcome and duration, plus the attributes given
 * (ids and counts only, never member content or secrets).
 */
export async function traced<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>,
  /** True for a failure that is the caller's to fix (a refused request),
   * not the service's: it ends the span with refused=true and no ERROR. */
  expected?: (error: unknown) => boolean
): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn()
    } catch (error) {
      if (expected?.(error)) span.setAttribute("refused", true)
      else {
        span.recordException(error as Error)
        span.setStatus({ code: SpanStatusCode.ERROR })
      }
      throw error
    } finally {
      span.end()
    }
  })
}

/** A request refused before any action ran (bad key, wrong app, limit), as
 * a span of its own, so a key hammering a limit shows up in Sensorium.
 * Refusals are the service doing its job, so only a limit (429) gets ERROR
 * status; the rest stay queryable by http.status without raising span.error. */
export function recordRefusal(
  name: string,
  attributes: Record<string, string | number | boolean | undefined>
) {
  const span = tracer.startSpan(name, {
    attributes: Object.fromEntries(
      Object.entries(attributes).filter(([, value]) => value !== undefined)
    ) as Record<string, string | number | boolean>,
  })
  if (attributes["http.status"] === 429)
    span.setStatus({ code: SpanStatusCode.ERROR })
  span.end()
}

/** Adds attributes to the active span (ids, counts and outcomes only);
 * a no-op outside a span. */
export function setSpanAttributes(
  attributes: Record<string, string | number | boolean | undefined>
) {
  const span = trace.getActiveSpan()
  if (!span) return
  for (const [key, value] of Object.entries(attributes))
    if (value !== undefined) span.setAttribute(key, value)
}

/** Marks the active span failed without throwing through it. The message
 * is fixed text from the caller, never an error from a service, which can
 * carry addresses. */
export function markSpanError(message: string) {
  trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR, message })
}

/** One launch of the installed app, as its phone timed it. */
export function recordLaunch(
  attributes: Record<string, string | number | boolean>
) {
  tracer.startSpan("app launch", { attributes }).end()
}
