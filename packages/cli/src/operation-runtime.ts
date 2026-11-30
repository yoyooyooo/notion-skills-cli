import { resolve } from "node:path"
import { Cause, ConfigProvider, Effect, Exit, Layer, Option } from "effect"
import { fail, type SkillsError } from "../../core/src/model.ts"
import { Notion } from "../../core/src/notion.ts"
import {
  createRequestMetrics,
  type RequestMetricsSnapshot,
} from "../../core/src/request-metrics.ts"
import { nodeRuntime } from "./runtime.ts"

export interface OperationOptions {
  /** Complete environment for local/management work or daemon startup. Public
   * remote clients use it for roots and credentials, never to reconfigure a daemon. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Relative configuration roots and outputs resolve here, without process.chdir. */
  readonly cwd?: string
  readonly signal?: AbortSignal
  /** Enable the existing bounded safe request trace (default limit 10000). */
  readonly metrics?: boolean
  /** Called once after cleanup; unacquired transport has zero attempts, absent acquired metrics are null. */
  readonly onRequestMetrics?: (snapshot: RequestMetricsSnapshot | null) => void
  /** A live consumer receives a Store reservation before remote results are returned. */
  readonly consumer?: { readonly instance_id: string; readonly pid: number }
}

export type OperationServices = Layer.Success<ReturnType<typeof nodeRuntime>["live"]>
type LocalOperationServices = Layer.Success<ReturnType<typeof nodeRuntime>["store"]>
const cancelled = () => fail("CANCELLED", "The SDK operation was cancelled.")

/** Selected installed artifacts stay readable with the service and network absent. */
export async function runOfflineRuntimeOperation<A>(
  operation: () => Effect.Effect<A, SkillsError, OperationServices>,
  options: OperationOptions = {},
): Promise<A> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(options.env ?? process.env))
    if (value !== undefined) env[key] = value
  try {
    if (options.signal?.aborted) throw cancelled()
    const result = await Effect.runPromiseExit(
      operation().pipe(
        Effect.provide(nodeRuntime(resolve(options.cwd ?? "."), env).offline),
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
        Effect.scoped,
      ),
      { signal: options.signal },
    )
    if (options.signal?.aborted) throw cancelled()
    if (Exit.isSuccess(result)) return result.value
    throw Option.getOrUndefined(Cause.findErrorOption(result.cause)) ?? Cause.squash(result.cause)
  } finally {
    options.onRequestMetrics?.(
      createRequestMetrics({ traceLimit: options.metrics ? 10_000 : 0 }).snapshot(),
    )
  }
}

/** Local selection must not construct the HTTP transport or request scheduler. */
export async function runLocalRuntimeOperation<A>(
  operation: () => Effect.Effect<A, SkillsError, LocalOperationServices>,
  options: OperationOptions,
): Promise<A> {
  let traceRequested = options.metrics === true
  try {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(options.env ?? process.env))
      if (value !== undefined) env[key] = value
    traceRequested = Number(env.NTN_SKILLS_REQUEST_TRACE_LIMIT ?? (traceRequested ? 10_000 : 0)) > 0
    if (options.signal?.aborted) throw cancelled()
    const effect = operation().pipe(
      Effect.provide(nodeRuntime(resolve(options.cwd ?? "."), env).store),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
      Effect.scoped,
    )
    const result = await Effect.runPromiseExit(effect, { signal: options.signal })
    if (options.signal?.aborted) throw cancelled()
    if (Exit.isSuccess(result)) return result.value
    throw Option.getOrUndefined(Cause.findErrorOption(result.cause)) ?? Cause.squash(result.cause)
  } finally {
    // This scope cannot acquire HTTP; retain the requested trace coverage for its zero attempts.
    options.onRequestMetrics?.(
      createRequestMetrics({ traceLimit: traceRequested ? 10_000 : 0 }).snapshot(),
    )
  }
}

/** Shared Promise boundary for explicitly selected consumption or management
 * operations. The operation factory owns its input and capability checks. */
export async function runRuntimeOperation<A>(
  operation: () => Effect.Effect<A, SkillsError, OperationServices>,
  options: OperationOptions,
): Promise<A> {
  let transportAcquired = false
  let traceRequested = options.metrics === true
  let requestMetrics: (() => RequestMetricsSnapshot) | undefined
  try {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(options.env ?? process.env))
      if (value !== undefined) env[key] = value
    if (options.metrics && env.NTN_SKILLS_REQUEST_TRACE_LIMIT === undefined)
      env.NTN_SKILLS_REQUEST_TRACE_LIMIT = "10000"
    traceRequested = Number(env.NTN_SKILLS_REQUEST_TRACE_LIMIT ?? 0) > 0
    if (options.signal?.aborted) throw cancelled()
    const cwd = resolve(options.cwd ?? ".")
    const effect = operation()
    const program = Effect.gen(function* () {
      const notion = yield* Notion
      transportAcquired = true
      requestMetrics = notion.requestMetrics
      return yield* effect
    }).pipe(
      Effect.provide(nodeRuntime(cwd, env).live),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
      Effect.scoped,
    )
    const result = await Effect.runPromiseExit(program, { signal: options.signal })
    if (options.signal?.aborted) throw cancelled()
    if (Exit.isSuccess(result)) return result.value
    const error = Option.getOrUndefined(Cause.findErrorOption(result.cause))
    throw error ?? Cause.squash(result.cause)
  } finally {
    // Every HTTP-capable Effect executes after the Notion acquisition gate.
    // Before that gate, cancellation/failure proves zero attempts; afterwards,
    // absent transport metrics remain unknown rather than becoming zero.
    options.onRequestMetrics?.(
      transportAcquired
        ? (requestMetrics?.() ?? null)
        : createRequestMetrics({ traceLimit: traceRequested ? 10_000 : 0 }).snapshot(),
    )
  }
}
