import {
  cancellation,
  distribution,
  installedOperation,
  readFixedSelection,
  processConsumer,
  zero,
} from "./consumer-handoff.ts"
import { resolve } from "node:path"
import { Effect } from "effect"
import { fail, property, SkillsError } from "../../core/src/model.ts"
import { consume as coreConsume, decodeConsumeInput } from "../../core/src/consumer.ts"
import { CONSUMER_CONTRACT_VERSION } from "../../core/src/consumer-model.ts"
import { bindTarget, fileRef, parseTarget } from "../../core/src/ref.ts"
import type { PrepareBinding } from "../../core/src/graph-prepare-model.ts"
import {
  readSkill as coreReadSkill,
  listSkill as coreListSkill,
  resolveReference as coreResolveReference,
} from "../../core/src/snapshot.ts"
import {
  readResources as coreReadResources,
  decodeResourceReadInput,
} from "../../core/src/resource-read.ts"
import {
  listCatalog as coreListCatalog,
  listSkills as coreListSkills,
  validateListPage,
} from "../../core/src/catalog-consumption.ts"
import { credentialLocalIdentity, ScopeSchema } from "../../core/src/cache.ts"
import {
  NotionCredentialProvider,
  NotionCredentialProviderLive,
} from "../../core/src/notion-credential.ts"
import { selectedLibraryId } from "../../core/src/library-selection.ts"
import { Store } from "../../core/src/store.ts"
import {
  runLocalRuntimeOperation,
  runOfflineRuntimeOperation,
  type OperationOptions,
} from "./operation-runtime.ts"
import {
  consumerServiceRequest,
  serviceOperationOptions,
  type ConsumerServiceMethod,
  type ServiceCallOptions,
} from "./consumer-service-client.ts"
import type * as Operations from "./service-operations.ts"
import {
  decodeConsumeResult as decodeCoreConsumeResult,
  decodeResourceReadResult as decodeCoreResourceReadResult,
  validateSdkOptions,
} from "./service-operations.ts"
import { noConsumptionWrites } from "../../core/src/consumption-effects.ts"
import {
  RESOURCE_READ_CONTRACT_VERSION,
  RESOURCE_READ_DEFAULT_BUDGET,
} from "../../core/src/resource-read-model.ts"

export type LocalReservation = {
  readonly instance_id: string
  readonly reservation_id: string
  readonly expires_at: number
}
export type LocalHandoff = { readonly local_reservation?: LocalReservation }
export type ConsumeResult = Operations.ConsumeResult & LocalHandoff
export type ResourceReadResult = Operations.ResourceReadResult & LocalHandoff

export type * from "./service-operations.ts"
export type * from "../../core/src/local-distribution.ts"
export {
  SDK_VERSION,
  PACKAGE_VERSION,
  SKILL_REF_VERSION,
  COMMAND_OUTPUT_PROOF_VERSION,
  SOURCE_MATERIALIZATION_VERSION,
  CONTENT_SEARCH_CONTRACT_VERSION,
  CONSUMPTION_EFFECTS_VERSION,
  CONSUMER_CONTRACT_VERSION,
  SOURCE_IDENTITY_COMPILER,
  SkillsError,
  parseDuration,
  compareNativeMarkdown,
  resolveCatalogReference,
  READ_OUTPUT_PROOF_VERSION,
  RESOURCE_READ_CONTRACT_VERSION,
  RESOURCE_READ_EFFECTS_VERSION,
  RESOURCE_READ_DEFAULT_BUDGET,
  RESOURCE_READ_MAX_BUDGET,
  CANDIDATE_SNAPSHOT_CONTRACT_VERSION,
  readCandidateSnapshot,
  selectLibrary,
  mcpAuthStatus,
  mcpLogin,
  mcpLogout,
  mcpSetToken,
} from "./service-operations.ts"

function reservationFrom(value: unknown): LocalReservation | undefined {
  if (value === undefined) return undefined
  const selected = property(value)
  if (
    typeof selected.instance_id !== "string" ||
    typeof selected.reservation_id !== "string" ||
    !Number.isSafeInteger(selected.expires_at)
  )
    throw fail(
      "SERVICE_PROTOCOL_MISMATCH",
      "The service returned an invalid local reference handoff.",
    )
  return {
    instance_id: selected.instance_id,
    reservation_id: selected.reservation_id,
    expires_at: Number(selected.expires_at),
  }
}
export async function decodeConsumeResult(
  value: unknown,
  expected?: Operations.ConsumeInput,
): Promise<ConsumeResult> {
  const { local_reservation, ...proof } = property(value)
  const decoded = await decodeCoreConsumeResult(proof, expected)
  const handoff = reservationFrom(local_reservation)
  return handoff ? { ...decoded, local_reservation: handoff } : decoded
}
export async function decodeResourceReadResult(
  value: unknown,
  expected?: Operations.ResourceReadInput,
): Promise<ResourceReadResult> {
  const { local_reservation, ...proof } = property(value)
  const decoded = await decodeCoreResourceReadResult(proof, expected)
  const handoff = reservationFrom(local_reservation)
  return handoff ? { ...decoded, local_reservation: handoff } : decoded
}

/** One versioned IPC owner; rich proofs retain the independent core decoders. */
async function remote<T>(
  method: ConsumerServiceMethod,
  input: unknown,
  options: ServiceCallOptions = {},
  decode?: (value: unknown) => Promise<T>,
): Promise<T> {
  let submitted = false,
    reported = false
  let handoff: LocalReservation | undefined
  try {
    if (options.signal?.aborted) throw cancellation()
    validateSdkOptions(options)
    const selected = serviceOperationOptions({
      ...options,
      consumer: options.consumer ?? processConsumer,
    })
    submitted = true
    const response = property(
      await consumerServiceRequest(method, { value: input, options: selected }, options),
    )
    if (!Object.hasOwn(response, "value") || !Object.hasOwn(response, "request_metrics"))
      throw fail("SERVICE_PROTOCOL_MISMATCH", "The service operation envelope is incomplete.")
    if (response.request_metrics !== null) {
      const metrics = property(response.request_metrics)
      if (
        typeof metrics.total_requests !== "number" ||
        typeof metrics.request_bytes !== "number" ||
        typeof metrics.response_bytes !== "number" ||
        !Array.isArray(metrics.trace)
      )
        throw fail("SERVICE_PROTOCOL_MISMATCH", "The service request metrics are invalid.")
    }
    reported = true
    options.onRequestMetrics?.(
      response.request_metrics as Parameters<NonNullable<OperationOptions["onRequestMetrics"]>>[0],
    )
    handoff = reservationFrom(response.local_reservation)
    const value = decode ? await decode(response.value) : (response.value as T)
    if (options.signal?.aborted) throw cancellation()
    if (handoff === undefined) return value
    if (value === null || typeof value !== "object")
      throw fail("SERVICE_PROTOCOL_MISMATCH", "A reference handoff requires an artifact result.")
    if (options.consumer === undefined) {
      await distribution(options).commit(handoff)
      return value
    }
    return Object.assign(value, { local_reservation: handoff })
  } catch (error) {
    if (handoff) await distribution(options).release(handoff)
    if (!reported) options.onRequestMetrics?.(submitted ? null : zero(options))
    throw error
  }
}

export async function consume(
  input: unknown,
  options: Operations.ConsumeOptions = {},
): Promise<ConsumeResult> {
  let started = false
  try {
    const decoded = decodeConsumeInput(input)
    started = true
    if (decoded.freshness?.policy === "offline")
      return await installedOperation(
        () =>
          runOfflineRuntimeOperation(
            () =>
              coreConsume(decoded, {
                library: options.library,
                execution: options.execution,
                metrics: options.metrics,
              }),
            options,
          ),
        options,
      )
    return await remote("consume", decoded, options, decodeConsumeResult)
  } catch (error) {
    if (!started) options.onRequestMetrics?.(zero(options))
    if (!(error instanceof SkillsError)) throw error
    const effects = noConsumptionWrites()
    return error.code === "CANCELLED"
      ? { version: CONSUMER_CONTRACT_VERSION, status: "cancelled", reason: "interrupted", effects }
      : {
          version: CONSUMER_CONTRACT_VERSION,
          status: "failed",
          effects,
          error: { code: error.code, message: error.message, details: error.details },
        }
  }
}
export async function readResources(
  input: unknown,
  options: Operations.ResourceReadOptions = {},
): Promise<ResourceReadResult> {
  const startedAt = Date.now()
  let started = false
  try {
    const decoded = decodeResourceReadInput(input)
    started = true
    const timeBudgetMs = decoded.budget?.timeBudgetMs ?? RESOURCE_READ_DEFAULT_BUDGET.timeBudgetMs
    const acquire = async () => {
      try {
        return await remote<ResourceReadResult>(
          "readResources",
          decoded,
          { ...options, deadline: startedAt + timeBudgetMs },
          decodeResourceReadResult,
        )
      } catch (error) {
        if (error instanceof SkillsError && error.code === "SERVICE_WAIT_TIMEOUT")
          throw fail(
            "RESOURCE_TIME_BUDGET",
            "Resource reading exceeded its complete-operation time budget.",
            { time_budget_ms: timeBudgetMs },
          )
        throw error
      }
    }
    return await readFixedSelection(
      (local) =>
        runOfflineRuntimeOperation(
          () => coreReadResources(decoded, { ...options, offline: true }),
          local,
        ),
      options.offline ? undefined : acquire,
      options,
    )
  } catch (error) {
    if (!started) options.onRequestMetrics?.(zero(options))
    if (!(error instanceof SkillsError)) throw error
    const effects = noConsumptionWrites()
    return error.code === "CANCELLED"
      ? {
          version: RESOURCE_READ_CONTRACT_VERSION,
          status: "cancelled",
          reason: "interrupted",
          effects,
        }
      : {
          version: RESOURCE_READ_CONTRACT_VERSION,
          status: "failed",
          effects,
          error: { code: error.code, message: error.message, details: error.details },
        }
  }
}
function validateScalarTarget(target: string, options: Operations.ReadSkillOptions) {
  try {
    if (options.signal?.aborted) throw cancellation()
    if (options.from && options.path !== undefined)
      throw fail("INVALID_ARGUMENT", "--from and --path cannot be combined.")
    const containing = parseTarget(options.from ?? target, options.from ? undefined : options.path)
    if (!options.from || !target.startsWith("skill://") || containing.snapshot === undefined)
      return containing
    const explicit = parseTarget(target)
    if (explicit.snapshot !== undefined) return explicit
    if (containing.kind === "skill" && containing.reference.scope.kind === "library") {
      const bound = bindTarget(explicit, containing.reference.scope.libraryId)
      if (bound.selector === containing.selector) return containing
    }
    return explicit
  } catch (error) {
    options.onRequestMetrics?.(zero(options))
    throw error
  }
}

export async function readSkill(
  target: string,
  options: Operations.ReadSkillOptions = {},
): Promise<Operations.ReadSkillResult> {
  const route = validateScalarTarget(target, options)
  const selected = options.output
    ? { ...options, output: resolve(options.cwd ?? ".", options.output) }
    : options
  if (selected.offline || route.snapshot !== undefined)
    return readFixedSelection(
      (local) =>
        runOfflineRuntimeOperation(
          () => coreReadSkill(target, { ...selected, offline: true }),
          local,
        ),
      selected.offline ? undefined : () => remote("readSkill", target, selected),
      selected,
    )
  return remote("readSkill", target, selected)
}
export async function listSkill(
  target: string,
  options: Operations.ListSkillOptions = {},
): Promise<Operations.ListSkillResult> {
  const route = validateScalarTarget(target, options)
  if (options.offline || route.snapshot !== undefined)
    return readFixedSelection(
      (local) =>
        runOfflineRuntimeOperation(
          () => coreListSkill(target, { ...options, offline: true }),
          local,
        ),
      options.offline ? undefined : () => remote("listSkill", target, options),
      options,
    )
  return remote("listSkill", target, options)
}
export async function resolveReference(
  relative: string,
  options: Operations.ResolveReferenceOptions,
): Promise<Operations.ResolveReferenceResult> {
  try {
    return await readFixedSelection(
      (local) =>
        runOfflineRuntimeOperation(
          () => coreResolveReference(relative, { ...options, offline: true }),
          local,
        ),
      options.offline ? undefined : () => remote("resolveReference", relative, options),
      options,
    )
  } catch (error) {
    if (error instanceof SkillsError)
      throw fail(error.code, error.message, {
        ...property(error.details),
        effects: noConsumptionWrites(),
      })
    throw error
  }
}
export function resolveLibrary(
  options: Operations.SdkOptions & { readonly library?: string } = {},
): ReturnType<typeof Operations.resolveLibrary> {
  return remote("resolveLibrary", undefined, options)
}
export function discoverSourceMembers(
  input: Parameters<typeof Operations.discoverSourceMembers>[0],
  options: Operations.SdkOptions = {},
): ReturnType<typeof Operations.discoverSourceMembers> {
  return remote("discoverSourceMembers", input, options)
}
export function contentSearch(
  input: Operations.ContentSearchInput,
  options: Operations.ContentSearchOptions,
): ReturnType<typeof Operations.contentSearch> {
  return remote("contentSearch", input, options)
}
export function listCatalog(
  options: Operations.ListCatalogOptions = {},
): Promise<Operations.ListCatalogResult> {
  if (options.offline)
    return runOfflineRuntimeOperation(() => {
      validateSdkOptions(options)
      return coreListCatalog(options)
    }, options)
  return remote("listCatalog", undefined, options)
}
export async function listSkills(
  options: Operations.ListSkillsOptions = {},
): Promise<Operations.ListSkillsResult> {
  try {
    validateSdkOptions(options)
    validateListPage(options)
  } catch (error) {
    options.onRequestMetrics?.(zero(options))
    throw error
  }
  if (options.offline) return runOfflineRuntimeOperation(() => coreListSkills(options), options)
  return remote("listSkills", undefined, options)
}

type LocalOptions = OperationOptions & { readonly library?: string }
async function localBinding(options: LocalOptions) {
  return runLocalRuntimeOperation(() => {
    validateSdkOptions(options)
    return Effect.gen(function* () {
      const library_id = yield* selectedLibraryId(options.library)
      const credential = yield* Effect.flatMap(
        NotionCredentialProvider,
        (provider) => provider.resolve,
      ).pipe(Effect.provide(NotionCredentialProviderLive))
      const identity = yield* credentialLocalIdentity(credential.identity)
      const store = yield* Store
      const mapped = yield* store.readJson(`cache/identities/${identity.key}.json`, ScopeSchema)
      if (!mapped)
        return yield* Effect.fail(
          fail(
            "CACHE_SCOPE_UNAVAILABLE",
            "This credential has no accepted local scope. Ask the consumption service to sync this Library.",
          ),
        )
      return { scope: mapped.scope, library_id }
    })
  }, options)
}

/** Read existing files and metadata only. Importing the SDK starts no service. */
export async function readLocalView(options: LocalOptions = {}) {
  return distribution(options).readLocalView(await localBinding(options))
}
export async function readInstalled(
  input: {
    readonly artifact_id: string
    readonly scope?: string
    readonly library?: string
    readonly complete?: boolean
  },
  options: OperationOptions = {},
) {
  const binding = await localBinding({ ...options, library: input.library })
  if (input.scope !== undefined && input.scope !== binding.scope)
    throw fail("CACHE_SCOPE_UNAVAILABLE", "The artifact belongs to another credential scope.")
  return distribution(options).readInstalled({
    ...binding,
    artifact_id: input.artifact_id,
    complete: input.complete,
  })
}

/** Prepare the full selected closure directly from the one installed file Store. */
export async function consumeInstalled(
  input: {
    readonly library?: string
    readonly artifact_ids: readonly string[]
    readonly requires?: readonly string[]
    readonly purpose?: "use" | "inspect"
    readonly sessionBindings?: readonly PrepareBinding[]
  },
  options: Operations.ConsumeOptions = {},
): Promise<ConsumeResult> {
  const localOptions = { ...options, onRequestMetrics: undefined }
  try {
    if (!Array.isArray(input.artifact_ids) || input.artifact_ids.length === 0)
      throw fail("INVALID_ARGUMENT", "Installed consumption requires at least one exact artifact.")
    const binding = await localBinding({
      ...localOptions,
      library: input.library ?? options.library,
    })
    const local = distribution(options)
    const supplied = new Map((input.sessionBindings ?? []).map((value) => [value.record.id, value]))
    const rootArtifacts = new Set(input.artifact_ids)
    const installed = await Promise.all(
      [...new Set([...input.artifact_ids, ...(input.requires ?? [])])].map((artifact_id) =>
        local.readInstalled({ ...binding, artifact_id }),
      ),
    )
    for (const value of installed) {
      const manifest = value.manifest
      if (supplied.has(manifest.record.id)) continue
      const main = manifest.files.find((file) => file.path === manifest.entrypoint)
      if (!main) throw fail("LOCAL_ARTIFACT_INVALID", "The installed manifest has no main file.")
      supplied.set(manifest.record.id, {
        record: manifest.record,
        scope: manifest.scope,
        snapshot_id: manifest.snapshot_id,
        version_id: manifest.version_id,
        body_sha256: main.sha256,
        ref: fileRef(manifest.record.id, manifest.entrypoint, manifest.snapshot_id),
      })
    }
    const targets = installed
      .filter((value) => rootArtifacts.has(value.manifest.snapshot_id))
      .map((value) => {
        const selected = supplied.get(value.manifest.record.id)
        if (!selected)
          throw fail("LOCAL_ARTIFACT_INVALID", "The root selection has no immutable binding.")
        return selected.ref
      })
    return await consume(
      {
        version: CONSUMER_CONTRACT_VERSION,
        targets,
        purpose: input.purpose ?? "use",
        sessionBindings: [...supplied.values()],
        freshness: { policy: "offline" },
      },
      { ...localOptions, library: input.library ?? options.library },
    )
  } finally {
    options.onRequestMetrics?.(zero(options))
  }
}
export async function reserveLocalSelection(
  input: {
    readonly library?: string
    readonly scope?: string
    readonly instance_id: string
    readonly pid: number
    readonly bindings?: readonly string[]
    readonly artifacts?: readonly string[]
  },
  options: OperationOptions = {},
) {
  const binding = await localBinding({ ...options, library: input.library })
  if (input.scope !== undefined && input.scope !== binding.scope)
    throw fail("CACHE_SCOPE_UNAVAILABLE", "The selection belongs to another credential scope.")
  return distribution(options).reserve({
    ...binding,
    instance_id: input.instance_id,
    pid: input.pid,
    bindings: input.bindings,
    artifacts: input.artifacts,
  })
}
export async function commitLocalSelection(
  input: { readonly instance_id: string; readonly reservation_id: string },
  options: OperationOptions = {},
) {
  try {
    return await distribution(options).commit(input)
  } finally {
    options.onRequestMetrics?.(zero(options))
  }
}
export async function releaseLocalSelection(
  input: { readonly instance_id: string; readonly reservation_id?: string },
  options: OperationOptions = {},
) {
  try {
    return await distribution(options).release(input)
  } finally {
    options.onRequestMetrics?.(zero(options))
  }
}
export async function serviceSync(
  input: { readonly library?: string } = {},
  options: OperationOptions = {},
) {
  try {
    return await consumerServiceRequest("sync", input, options)
  } finally {
    options.onRequestMetrics?.(null)
  }
}
export function serviceStatus(options: OperationOptions = {}) {
  return consumerServiceRequest("status", {}, options)
}

/** CLI consumer adapters use the same service owner and private operation set. */
export function serviceConsumerOperation<T>(
  method: ConsumerServiceMethod,
  input: unknown,
  options: OperationOptions = {},
): Promise<T> {
  return remote(method, input, options)
}
