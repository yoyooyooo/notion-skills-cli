import { randomUUID } from "node:crypto"
import { createLocalDistribution } from "../../core/src/local-distribution.ts"
import { createRequestMetrics } from "../../core/src/request-metrics.ts"
import { noConsumptionWrites } from "../../core/src/consumption-effects.ts"
import { consumerServicePaths } from "./consumer-service-paths.ts"
import type { OperationOptions } from "./operation-runtime.ts"
import { validateSdkOptions } from "./service-operations.ts"
import { fail, property } from "../../core/src/model.ts"
import type { DistributionBinding } from "../../core/src/local-distribution.ts"

/** References in the finite current consume/read/prepare result set. The result
 * producer or proof decoder validates its content before this ownership handoff. */
export function selectedArtifactReferences(
  value: unknown,
): { binding: DistributionBinding; artifacts: string[] } | undefined {
  const result = property(value)
  const manifests: Record<string, unknown>[] = []
  if (Array.isArray(result.entries))
    for (const item of result.entries) manifests.push(property(property(item).manifest))
  else if (result.manifest) manifests.push(property(result.manifest))
  else if (Array.isArray(result.session_bindings))
    for (const item of result.session_bindings) manifests.push(property(item))
  else if (result.snapshot_id && result.record) manifests.push(result)
  let binding: DistributionBinding | undefined
  const artifacts: string[] = []
  for (const manifest of manifests) {
    const locator = property(property(manifest.record).locator)
    if (
      typeof manifest.scope !== "string" ||
      typeof manifest.snapshot_id !== "string" ||
      typeof locator.library_id !== "string"
    )
      continue
    const selected = { scope: manifest.scope, library_id: locator.library_id }
    if (binding && (binding.scope !== selected.scope || binding.library_id !== selected.library_id))
      throw fail(
        "SERVICE_PROTOCOL_MISMATCH",
        "One consumption result crossed a local Library boundary.",
      )
    binding = selected
    artifacts.push(manifest.snapshot_id)
  }
  return binding && artifacts.length ? { binding, artifacts: [...new Set(artifacts)] } : undefined
}

const producerId = "sdk_producer_" + randomUUID()
export const processConsumer = {
  instance_id: `sdk_${process.pid}_${randomUUID()}`,
  pid: process.pid,
}

export const distribution = (options: OperationOptions) =>
  createLocalDistribution({
    root: consumerServicePaths(options.env ?? process.env, options.cwd).root,
  })

export const zero = (options: OperationOptions) =>
  createRequestMetrics({
    traceLimit: Number(
      (options.env ?? process.env).NTN_SKILLS_REQUEST_TRACE_LIMIT ?? (options.metrics ? 10_000 : 0),
    ),
  }).snapshot()
export const cancellation = () =>
  fail("CANCELLED", "The consumption wait was cancelled.", { effects: noConsumptionWrites() })

export async function installedOperation<A>(
  run: () => Promise<A>,
  options: OperationOptions,
): Promise<A> {
  if (options.signal?.aborted) {
    options.onRequestMetrics?.(zero(options))
    throw cancellation()
  }
  try {
    validateSdkOptions(options)
  } catch (error) {
    options.onRequestMetrics?.(zero(options))
    throw error
  }
  const local = distribution(options)
  return local.withProduction({ instance_id: producerId, pid: process.pid }, async () => {
    const value = await run()
    const selected = selectedArtifactReferences(value)
    if (!selected || value === null || typeof value !== "object") return value
    const consumer = options.consumer ?? processConsumer
    const reservation = await local.reserve({
      ...selected.binding,
      artifacts: selected.artifacts,
      ...consumer,
    })
    if (options.signal?.aborted) {
      await local.release({ ...consumer, reservation_id: reservation.reservation_id })
      throw cancellation()
    }
    if (options.consumer === undefined) {
      await local.commit({
        instance_id: consumer.instance_id,
        reservation_id: reservation.reservation_id,
      })
      return value
    }
    return Object.assign(value, {
      local_reservation: {
        instance_id: consumer.instance_id,
        reservation_id: reservation.reservation_id,
        expires_at: reservation.expires_at,
      },
    })
  })
}
