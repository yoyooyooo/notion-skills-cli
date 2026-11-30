import { selectedArtifactReferences } from "./consumer-handoff.ts"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { createHash, randomUUID } from "node:crypto"
import { chmod, mkdir, open, readFile, rename, unlink } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { homedir } from "node:os"
import { Schema } from "effect"
import { fail, property, SkillsError } from "../../core/src/model.ts"
import {
  createLocalDistribution,
  type DistributionBinding,
} from "../../core/src/local-distribution.ts"
import { openFixedSnapshotFiles } from "../../core/src/fixed-snapshot-files.ts"
import { bindEntryTarget } from "../../core/src/catalog.ts"
import { listViews } from "../../core/src/views.ts"
import { exportSkill } from "../../core/src/export.ts"
import { parseTarget } from "../../core/src/ref.ts"
import { prepareGraph } from "../../core/src/graph-prepare.ts"
import { PrepareInputSchema } from "../../core/src/graph-prepare-model.ts"
import { resolveSkillRef } from "../../core/src/snapshot.ts"
import { observeDistributionTargets } from "../../core/src/target-observer.ts"
import { currentArtifactFreshness, garbageCollectCache } from "../../core/src/cache.ts"
import { CONSUMER_CONTRACT_VERSION } from "../../core/src/consumer-model.ts"
import type { RequestMetricsSnapshot } from "../../core/src/request-metrics.ts"
import type { McpAuthorizationRequest } from "../../core/src/notion-mcp-auth.ts"
import { runRuntimeOperation, runOfflineRuntimeOperation } from "./operation-runtime.ts"
import * as operations from "./service-operations.ts"
import {
  consumerServicePaths,
  serviceCredentialFingerprint,
  type ServiceEnvironment,
} from "./consumer-service-paths.ts"
import {
  CONSUMER_SERVICE_VERSION,
  consumerServiceWaitBudget,
  type ConsumerServiceMessage,
} from "./consumer-service-client.ts"

export interface ConsumerServiceConfiguration {
  readonly version: 1
  readonly libraries: readonly string[]
  readonly observe_interval_ms: number
  readonly preparation_concurrency: number
}
const defaultConfiguration = {
  version: 1,
  libraries: [],
  observe_interval_ms: 300000,
  preparation_concurrency: 2,
} satisfies ConsumerServiceConfiguration

function integer(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max)
    throw fail("CONFIG_ERROR", "Consumer service limits are outside their supported range.")
  return value
}
export async function readConsumerServiceConfiguration(
  env: ServiceEnvironment = process.env,
): Promise<ConsumerServiceConfiguration> {
  const paths = consumerServicePaths(env)
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(paths.configuration, "utf8"))
  } catch (error) {
    if (property(error).code !== "ENOENT") throw error
    const config = property(
      JSON.parse(
        await readFile(join(paths.configRoot, "config.json"), "utf8").catch((error) => {
          if (property(error).code === "ENOENT") return "{}"
          throw error
        }),
      ),
    )
    return {
      ...defaultConfiguration,
      libraries: typeof config.default_library === "string" ? [config.default_library] : [],
    }
  }
  const value = property(raw)
  if (
    value.version !== 1 ||
    !Array.isArray(value.libraries) ||
    value.libraries.some((x) => typeof x !== "string" || !x.trim())
  )
    throw fail(
      "CONFIG_ERROR",
      "consumer-service.json must declare version 1 and exact Library IDs.",
    )
  return {
    version: 1,
    libraries: [...new Set<string>(value.libraries)],
    observe_interval_ms: integer(value.observe_interval_ms, 300000, 1000, 86400000),
    preparation_concurrency: integer(value.preparation_concurrency, 2, 1, 8),
  }
}
export async function writeConsumerServiceConfiguration(
  configuration: ConsumerServiceConfiguration,
  env: ServiceEnvironment = process.env,
) {
  const paths = consumerServicePaths(env)
  await mkdir(paths.configRoot, { recursive: true, mode: 0o700 })
  await writeAtomic(paths.configuration, configuration)
  return readConsumerServiceConfiguration(env)
}
async function writeAtomic(path: string, value: unknown) {
  const pending = path + "." + randomUUID() + ".pending"
  const file = await open(pending, "wx", 0o600)
  try {
    try {
      await file.writeFile(JSON.stringify(value, null, 2) + "\n")
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(pending, path)
  } catch (error) {
    // Cleanup must not replace the publication error.
    await unlink(pending).catch(() => {})
    throw error
  }
  const directory = await open(dirname(path), "r")
  try {
    await directory.sync()
  } finally {
    await directory.close()
  }
}
type JobSummary = {
  id: string
  method: string
  library: string | null
  started_at: number
  state: "running" | "complete" | "failed"
  finished_at?: number
  error?: string
  requests: number
  request_bytes: number
  response_bytes: number
  unknown_request_bytes: number
  unknown_response_bytes: number
  source_acquisitions: number
  source_repository_object_bytes: number
  unknown_source_repository_object_bytes: number
  source_cat_file_bytes: number
  source_wire_bytes: null
  unknown_metrics: number
}
type SharedJob<A> = { ready: Promise<A>; done: Promise<void>; waiters: number; drained: () => void }
type ResultEnvelope = {
  value: unknown
  request_metrics: RequestMetricsSnapshot | null
  local_reservation?: { instance_id: string; reservation_id: string; expires_at: number }
}

/** A process-held SQLite lock owns remote consumption. The independent local
 * reference barrier stays usable while this supervised service is stopped. */
export async function runConsumerService(env: ServiceEnvironment = process.env) {
  const paths = consumerServicePaths(env)
  const environment: ServiceEnvironment = { ...env }
  await mkdir(paths.serviceRoot, { recursive: true, mode: 0o700 })
  let configuration = await readConsumerServiceConfiguration(environment)
  const { DatabaseSync } = await import("node:sqlite")
  const lifetime = new DatabaseSync(join(paths.serviceRoot, "owner.sqlite"))
  try {
    lifetime.exec(
      "PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS owner (singleton INTEGER PRIMARY KEY); BEGIN IMMEDIATE;",
    )
  } catch (error) {
    lifetime.close()
    throw fail(
      "SERVICE_ALREADY_RUNNING",
      "Another consumption service holds this user's writer lock.",
      { cause: String(error) },
    )
  }
  const distribution = createLocalDistribution({ root: paths.root })
  type ProjectionObservation = DistributionBinding & { observed_at: number } & (
      | { state: "running" }
      | ({ state: "ready" | "blocked" } & Awaited<ReturnType<typeof distribution.projectDefaults>>)
      | { state: "failed"; error: string }
    )
  const projections = new Map<string, ProjectionObservation>()
  const producer = { instance_id: "service_" + randomUUID(), pid: process.pid }
  let stopped = false,
    stopPromise: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let collectionTimer: ReturnType<typeof setTimeout> | undefined
  let collecting: Promise<unknown> | undefined
  const active = new Map<string, SharedJob<unknown>>()
  const controllers = new Set<AbortController>()
  const summaries: JobSummary[] = []
  const totals = {
    operations: 0,
    coalesced: 0,
    total_requests: 0,
    request_bytes: 0,
    response_bytes: 0,
    unknown_request_bytes: 0,
    unknown_response_bytes: 0,
    source_acquisitions: 0,
    source_repository_object_bytes: 0,
    unknown_source_repository_object_bytes: 0,
    source_cat_file_bytes: 0,
    source_wire_bytes: null,
    unknown_metrics: 0,
  }
  let collection: {
    state: "idle" | "running" | "complete" | "failed"
    started_at?: number
    finished_at?: number
    retired?: number
    retained?: number
    error?: string
  } = { state: "idle" }
  let serviceError: { code: string; observed_at: number } | null = null
  const startedAt = Date.now(),
    runId = randomUUID()
  const serviceCwd = resolve(environment.HOME ?? environment.USERPROFILE ?? homedir())
  const collect = () => {
    if (collecting) return collecting
    const started_at = Date.now()
    collection = { state: "running", started_at }
    collecting = runOfflineRuntimeOperation(() => garbageCollectCache(), {
      env: environment,
      cwd: serviceCwd,
    })
      .then((result) => {
        collection = {
          state: "complete",
          started_at,
          finished_at: Date.now(),
          retired: result.retired.length,
          retained: result.retained.length,
        }
      })
      .catch((error) => {
        collection = {
          state: "failed",
          started_at,
          finished_at: Date.now(),
          error: String(property(error).code ?? "STORAGE_ERROR"),
        }
      })
      .finally(async () => {
        collecting = undefined
        await persist()
      })
    return collecting
  }
  const collectAfterWork = () => {
    if (collectionTimer || stopped) return
    collectionTimer = setTimeout(() => {
      collectionTimer = undefined
      if (!stopped) void collect()
    }, 1000)
    collectionTimer.unref()
  }
  let persistChain = Promise.resolve()
  const status = () => ({
    version: 1,
    run_id: runId,
    pid: process.pid,
    started_at: startedAt,
    updated_at: Date.now(),
    configuration,
    http_accounting: {
      included: ["notion_rest"],
      unmetered: ["notion_mcp", "oauth"],
    },
    totals: { ...totals },
    active: active.size,
    collection: { ...collection },
    service_error: serviceError,
    projections: [...projections.values()],
    results: summaries.map((item) => ({ ...item })),
  })
  const persist = () => {
    const snapshot = status()
    persistChain = persistChain
      .then(() => writeAtomic(join(paths.serviceRoot, "status.json"), snapshot))
      .catch((error) => {
        process.stderr.write("consumer-service status: " + String(error) + "\n")
      })
    return persistChain
  }
  let running = 0
  const queued: Array<{ start: () => void; reject: (error: unknown) => void }> = []
  async function limited<A>(run: () => Promise<A>): Promise<A> {
    if (stopped) throw fail("SERVICE_STOPPING", "The consumption service is stopping.")
    if (running >= configuration.preparation_concurrency) {
      if (queued.length >= 128)
        throw fail(
          "SERVICE_BUSY",
          "The consumption queue is full; retry after current work completes.",
        )
      await new Promise<void>((start, reject) => queued.push({ start, reject }))
    } else running++
    try {
      return await run()
    } finally {
      const next = queued.shift()
      if (next) next.start()
      else running--
    }
  }
  async function counted<A>(
    method: string,
    library: string | undefined,
    run: (options: operations.SdkOptions) => Promise<A>,
  ): Promise<A> {
    const summary: JobSummary = {
      id: randomUUID(),
      method,
      library: library ?? null,
      started_at: Date.now(),
      state: "running",
      requests: 0,
      request_bytes: 0,
      response_bytes: 0,
      unknown_request_bytes: 0,
      unknown_response_bytes: 0,
      source_acquisitions: 0,
      source_repository_object_bytes: 0,
      unknown_source_repository_object_bytes: 0,
      source_cat_file_bytes: 0,
      source_wire_bytes: null,
      unknown_metrics: 0,
    }
    summaries.push(summary)
    if (summaries.length > 64) summaries.splice(0, summaries.length - 64)
    totals.operations++
    const controller = new AbortController()
    controllers.add(controller)
    const deadline = setTimeout(() => controller.abort(), 840000)
    deadline.unref()
    try {
      const value = await run({
        env: environment,
        cwd: serviceCwd,
        signal: controller.signal,
        metrics: false,
        onRequestMetrics: (metrics) => {
          if (metrics === null) {
            totals.unknown_metrics++
            summary.unknown_metrics++
            return
          }
          summary.requests += metrics.total_requests
          summary.request_bytes += metrics.request_bytes
          summary.response_bytes += metrics.response_bytes
          summary.source_acquisitions += metrics.source_acquisitions?.attempts ?? 0
          summary.unknown_request_bytes += metrics.unknown_request_bytes
          summary.unknown_response_bytes += metrics.unknown_response_bytes
          summary.source_repository_object_bytes +=
            metrics.source_acquisitions?.repository_object_bytes ?? 0
          summary.unknown_source_repository_object_bytes +=
            metrics.source_acquisitions?.unknown_repository_object_bytes ?? 0
          summary.source_cat_file_bytes += metrics.source_acquisitions?.cat_file_bytes ?? 0
          totals.total_requests += metrics.total_requests
          totals.request_bytes += metrics.request_bytes
          totals.response_bytes += metrics.response_bytes
          totals.source_acquisitions += metrics.source_acquisitions?.attempts ?? 0
          totals.unknown_request_bytes += metrics.unknown_request_bytes
          totals.unknown_response_bytes += metrics.unknown_response_bytes
          totals.source_repository_object_bytes +=
            metrics.source_acquisitions?.repository_object_bytes ?? 0
          totals.unknown_source_repository_object_bytes +=
            metrics.source_acquisitions?.unknown_repository_object_bytes ?? 0
          totals.source_cat_file_bytes += metrics.source_acquisitions?.cat_file_bytes ?? 0
        },
      })
      summary.state = "complete"
      return value
    } catch (error) {
      summary.state = "failed"
      summary.error = error instanceof SkillsError ? error.code : "INTERNAL_ERROR"
      throw error
    } finally {
      clearTimeout(deadline)
      controllers.delete(controller)
      summary.finished_at = Date.now()
      await persist()
    }
  }

  // Producer ownership outlives all shared waiters' local reference handoffs.
  async function coalesce<A, B = A>(
    key: string,
    run: () => Promise<A>,
    deliver?: (value: A) => Promise<B>,
  ): Promise<B> {
    let job = active.get(key) as SharedJob<A> | undefined
    if (job) totals.coalesced++
    else {
      let ready!: (value: A) => void, failed!: (error: unknown) => void, drained!: () => void
      const prepared = new Promise<A>((resolveReady, reject) => {
        ready = resolveReady
        failed = reject
      })
      const complete = new Promise<void>((resolveDrain) => {
        drained = resolveDrain
      })
      const selected: SharedJob<A> = {
        ready: prepared,
        done: Promise.resolve(),
        waiters: 0,
        drained,
      }
      let ownerKey = key
      active.set(key, selected)
      const closeSharing = () => {
        if (active.get(ownerKey) === selected) active.delete(ownerKey)
        ownerKey = "handoff:" + randomUUID()
        active.set(ownerKey, selected)
      }
      selected.done = distribution
        .withProduction(producer, async () => {
          try {
            const value = await run()
            // The final read-set check admits only callers already waiting. Keep
            // producer ownership for their handoffs without admitting later work.
            closeSharing()
            ready(value)
          } catch (error) {
            closeSharing()
            failed(error)
          }
          await complete
        })
        .catch((error) => {
          failed(error)
          throw error
        })
        .finally(() => {
          if (active.get(ownerKey) === selected) active.delete(ownerKey)
        })
      job = selected
    }
    job.waiters++
    try {
      const value = await job.ready
      return deliver ? await deliver(value) : (value as unknown as B)
    } finally {
      job.waiters--
      if (job.waiters === 0) job.drained()
      await job.done
      collectAfterWork()
    }
  }

  async function projectDefaults(binding: DistributionBinding): Promise<ProjectionObservation> {
    const key = binding.scope + ":" + binding.library_id
    const pending: ProjectionObservation = {
      ...binding,
      observed_at: Date.now(),
      state: "running",
    }
    projections.set(key, pending)
    let observation: ProjectionObservation
    try {
      const result = await distribution.projectDefaults(binding)
      observation = {
        ...pending,
        ...result,
        state: result.conflicts.length ? "blocked" : "ready",
      }
    } catch (error) {
      observation = {
        ...pending,
        state: "failed",
        error: String(property(error).code ?? "PROJECTION_FAILED"),
      }
    }
    // Projection is a repairable observation of V, not another authority. A
    // slower old attempt must not replace the diagnostics of a newer attempt.
    if (projections.get(key) === pending) {
      projections.set(key, observation)
      await persist()
    }
    return observation
  }
  async function revoke(binding: DistributionBinding) {
    const prior = await distribution.readTargets(binding)
    await distribution.acceptTargets({
      ...binding,
      generation: prior.generation + 1,
      targets: [],
      complete: false,
      scopeBlocked: true,
    })
    await projectDefaults(binding)
  }
  async function observeLibrary(library: string) {
    return coalesce("observe:" + library, async () => {
      try {
        const catalog = await counted("catalog", library, (options) =>
          runRuntimeOperation(() => observeDistributionTargets({ library }), options),
        )
        const binding = { scope: catalog.scope, library_id: catalog.library_id ?? library }
        for (const old of await distribution.listBindings())
          if (old.library_id === binding.library_id && old.scope !== binding.scope)
            await revoke(old)
        const previous = await distribution.readTargets(binding)
        const accepted = await distribution.acceptTargets({
          ...binding,
          generation: previous.generation + 1,
          complete: catalog.complete,
          targets: catalog.targets,
          scopeBlocked: catalog.scopeBlocked,
          denied_ids: catalog.denied_ids,
        })
        await projectDefaults(binding)
        return { binding, accepted }
      } catch (error) {
        if (
          error instanceof SkillsError &&
          ["AUTH_REQUIRED", "ACCESS_DENIED", "LIBRARY_NOT_FOUND"].includes(error.code)
        )
          for (const binding of await distribution.listBindings())
            if (binding.library_id.replaceAll("-", "") === library.replaceAll("-", ""))
              await revoke(binding)
        throw error
      }
    })
  }
  type Observation = Awaited<ReturnType<typeof observeLibrary>>
  const defaultWork = new Map<string, { latest?: Observation; task: Promise<void> }>()
  function installDefaults(observation: Observation): Promise<void> {
    const key = observation.binding.scope + ":" + observation.binding.library_id
    const previous = defaultWork.get(key)
    if (previous) {
      previous.latest = observation
      return previous.task
    }
    const work: { latest?: Observation; task: Promise<void> } = {
      latest: observation,
      task: Promise.resolve(),
    }
    defaultWork.set(key, work)
    work.task = (async () => {
      while (!stopped && work.latest) {
        const current = work.latest
        work.latest = undefined
        const wanted = current.accepted.targets.filter(
          (target) =>
            target.record.enabled &&
            target.record.default_context &&
            target.record.kind !== "prompt" &&
            !target.denied,
        )
        let cursor = 0
        await Promise.all(
          Array.from(
            { length: Math.min(configuration.preparation_concurrency, wanted.length) },
            async () => {
              while (!stopped && cursor < wanted.length) {
                const target = wanted[cursor++]
                if (!target) continue
                const id = target.record.id
                await coalesce("install:" + key + ":" + id + ":" + target.target, () =>
                  limited(async () => {
                    const latest = (await distribution.readTargets(current.binding)).targets.find(
                      (item) => item.record.id === id,
                    )
                    if (
                      !latest ||
                      latest.target !== target.target ||
                      latest.generation !== target.generation
                    )
                      return
                    const serving = latest.serving
                    if (
                      serving?.target === target.target &&
                      serving.target_generation === target.generation &&
                      serving.required_targets.every((expected) =>
                        current.accepted.targets.some(
                          (selected) =>
                            selected.record.id === expected.id &&
                            selected.target === expected.target &&
                            selected.generation === expected.generation &&
                            selected.record.enabled &&
                            !selected.denied,
                        ),
                      )
                    ) {
                      const freshness = await runOfflineRuntimeOperation(
                        () =>
                          currentArtifactFreshness({
                            scope: current.binding.scope,
                            artifacts: [
                              { id, artifact_id: serving.artifact_id },
                              ...serving.requires,
                            ],
                          }),
                        { env: environment, cwd: serviceCwd },
                      )
                      if (
                        freshness.current &&
                        (await distribution.readLocalView(current.binding)).entries.some(
                          (entry) => entry.id === id,
                        )
                      )
                        return
                    }
                    try {
                      await counted(
                        "default-install",
                        current.binding.library_id,
                        async (options) => {
                          const prepared = await operations.consume(
                            {
                              version: CONSUMER_CONTRACT_VERSION,
                              targets: [id],
                              purpose: "use",
                              freshness: { policy: "refresh" },
                            },
                            { ...options, library: current.binding.library_id },
                          )
                          if (prepared.status !== "ready")
                            throw fail(
                              prepared.status === "failed" ? prepared.error.code : "CANCELLED",
                              "The default installation could not prepare its complete Requires closure.",
                            )
                          for (const entry of prepared.entries)
                            await runRuntimeOperation(
                              () =>
                                openFixedSnapshotFiles(entry.manifest.snapshot_id, (snapshot) =>
                                  snapshot.files.map((file) => file.path),
                                ),
                              options,
                            )
                          const root = prepared.entries.find((entry) => entry.id === id)
                          if (!root)
                            throw fail(
                              "CONSUME_INVALID_PROOF",
                              "The installation omitted its root.",
                            )
                          const expected = prepared.entries.map((entry) => {
                            const selected = current.accepted.targets.find(
                              (item) => item.record.id === entry.id,
                            )
                            if (!selected)
                              throw fail(
                                "REQUIRES_INCOMPLETE",
                                "A Required target is outside the accepted observation.",
                              )
                            return {
                              id: selected.record.id,
                              target: selected.target,
                              generation: selected.generation,
                            }
                          })
                          await distribution.publishServing({
                            ...current.binding,
                            id,
                            target: target.target,
                            generation: target.generation,
                            artifact_id: root.manifest.snapshot_id,
                            expected_targets: expected,
                            requires: prepared.entries
                              .filter((entry) => entry.id !== id)
                              .map((entry) => ({
                                id: entry.id,
                                artifact_id: entry.manifest.snapshot_id,
                              })),
                          })
                          await projectDefaults(current.binding)
                        },
                      )
                    } catch (error) {
                      await distribution.markFailure({
                        ...current.binding,
                        id,
                        target: target.target,
                        generation: target.generation,
                        reason: error instanceof SkillsError ? error.code : "INTERNAL_ERROR",
                      })
                    }
                  }),
                )
              }
            },
          ),
        )
      }
      await collect()
    })().finally(() => {
      if (defaultWork.get(key) === work) defaultWork.delete(key)
    })
    return work.task
  }
  async function syncLibrary(library: string) {
    const observed = await observeLibrary(library)
    await installDefaults(observed)
    return {
      ...observed.binding,
      view: await distribution.readLocalView(observed.binding),
      projection: projections.get(observed.binding.scope + ":" + observed.binding.library_id),
    }
  }

  async function remoteOperation(
    method: string,
    raw: unknown,
    waiting: () => boolean,
    foreground: {
      readonly signal: AbortSignal
      readonly deadline: number
      readonly onAuthorize?: (request: McpAuthorizationRequest) => Promise<void>
    },
  ): Promise<ResultEnvelope> {
    const request = property(raw),
      policy = property(request.options),
      consumer = property(policy.consumer)
    for (const name of [
      "env",
      "cwd",
      "signal",
      "onRequestMetrics",
      "onAuthorize",
      "deadline",
      "can_authorize",
    ])
      if (Object.hasOwn(policy, name))
        throw fail("INVALID_ARGUMENT", "A client cannot replace the service execution environment.")
    if (typeof consumer.instance_id !== "string" || typeof consumer.pid !== "number")
      throw fail("INVALID_ARGUMENT", "A live consumer identity is required.")
    const { consumer: _consumer, ...selectedPolicy } = policy
    const library = typeof policy.library === "string" ? policy.library : undefined
    // A fixed-file acquisition admits current Source authority before sharing
    // only its immutable byte producer. A later caller must not inherit that
    // admission after a newer observed denial or unready Source. Whole-graph
    // consume may share its complete final read-set check; explicit refresh
    // always starts its own current observation.
    const shareGraph =
      method === "consume" &&
      property(property(request.value).freshness).policy !== "refresh" &&
      selectedPolicy.refresh !== true
    const key =
      "operation:" +
      createHash("sha256")
        .update(
          JSON.stringify([method, request.value, selectedPolicy, shareGraph ? null : randomUUID()]),
        )
        .digest("hex")
    return coalesce(
      key,
      () =>
        limited(() =>
          counted(method, library, async (base) => {
            let metrics: RequestMetricsSnapshot | null = null
            const options = {
              ...selectedPolicy,
              ...base,
              metrics: selectedPolicy.metrics === true,
              library,
              onRequestMetrics: (value: RequestMetricsSnapshot | null) => {
                metrics = value
                base.onRequestMetrics?.(value)
              },
            }
            const input = request.value
            let value: unknown
            switch (method) {
              case "consume":
                value = await operations.consume(input, options)
                break
              case "consumeTarget": {
                const selected = property(input)
                if (typeof selected.selector !== "string")
                  throw fail("INVALID_ARGUMENT", "A Skill target is required.")
                const selector = selected.selector
                const request = Schema.decodeUnknownSync(PrepareInputSchema)({
                  roots: [selector],
                  purpose: "use",
                  freshness: selected.freshness,
                })
                value = await runRuntimeOperation(
                  () => operations.consumeTargetEffect(selector, request.freshness, options),
                  options,
                )
                break
              }
              case "readResources": {
                const exhausted = () =>
                  fail(
                    "RESOURCE_TIME_BUDGET",
                    "Resource reading exceeded its complete-operation time budget.",
                    { deadline: foreground.deadline },
                  )
                const remaining = foreground.deadline - Date.now()
                if (remaining <= 0) throw exhausted()
                // Preserve the caller's absolute budget across daemon queuing
                // and runtime acquisition. A disconnected caller does not own
                // this finite producer or another immutable-byte waiter.
                const expiry = new AbortController()
                const timer = setTimeout(() => expiry.abort(), remaining)
                timer.unref()
                try {
                  value = await operations.readResources(input, {
                    ...options,
                    signal: AbortSignal.any([base.signal!, expiry.signal]),
                  })
                  if (expiry.signal.aborted || Date.now() >= foreground.deadline) throw exhausted()
                } finally {
                  clearTimeout(timer)
                }
                break
              }
              case "listCatalog":
                value = await operations.listCatalog(options)
                break
              case "listSkills":
                value = await operations.listSkills(options)
                break
              case "resolveLibrary":
                value = await operations.resolveLibrary(options)
                break
              case "readSkill":
              case "listSkill":
              case "resolveReference": {
                if (typeof input !== "string")
                  throw fail("INVALID_ARGUMENT", "An exact reference string is required.")
                if (method === "readSkill") value = await operations.readSkill(input, options)
                else if (method === "listSkill") value = await operations.listSkill(input, options)
                else {
                  if (typeof policy.from !== "string")
                    throw fail("INVALID_ARGUMENT", "The containing file reference is required.")
                  value = await operations.resolveReference(input, {
                    ...options,
                    from: policy.from,
                  })
                }
                break
              }
              case "discoverSourceMembers": {
                const selected = property(input)
                if (typeof selected.library !== "string")
                  throw fail("INVALID_ARGUMENT", "A Library is required.")
                value = await operations.discoverSourceMembers(
                  {
                    library: selected.library,
                    ...(typeof selected.query === "string" ? { query: selected.query } : {}),
                    ...(typeof selected.source_id === "string"
                      ? { source_id: selected.source_id }
                      : {}),
                    ...(typeof selected.requires_of === "string"
                      ? { requires_of: selected.requires_of }
                      : {}),
                  },
                  options,
                )
                break
              }
              case "contentSearch": {
                const selected = property(input)
                if (typeof selected.query !== "string" || !library)
                  throw fail("INVALID_ARGUMENT", "Content search requires Library and query.")
                value = await operations.contentSearch(
                  {
                    query: selected.query,
                    ...(typeof selected.limit === "number" ? { limit: selected.limit } : {}),
                  },
                  {
                    ...options,
                    library,
                    signal: AbortSignal.any([base.signal!, foreground.signal]),
                    deadline: foreground.deadline,
                    onAuthorize: foreground.onAuthorize,
                  },
                )
                break
              }
              case "bindEntryTarget":
                if (typeof input !== "string")
                  throw fail("INVALID_ARGUMENT", "A target reference is required.")
                value = await runRuntimeOperation(
                  () => bindEntryTarget(parseTarget(input), options),
                  options,
                )
                break
              case "listViews":
                value = await runRuntimeOperation(() => listViews(options), options)
                break
              case "resolveSkillRef": {
                const selected = property(input)
                if (typeof selected.from !== "string" || typeof selected.relative !== "string")
                  throw fail("INVALID_ARGUMENT", "Containing ref and relative path are required.")
                const from = selected.from,
                  relative = selected.relative
                value = await runRuntimeOperation(
                  () => resolveSkillRef(from, relative, options),
                  options,
                )
                break
              }
              case "exportSkill": {
                if (typeof input !== "string" || typeof policy.output !== "string")
                  throw fail(
                    "INVALID_ARGUMENT",
                    "Export requires an exact target and absolute output.",
                  )
                const output = resolve(policy.output),
                  format = policy.format
                if (
                  output !== policy.output ||
                  (format !== undefined && format !== "zip" && format !== "directory")
                )
                  throw fail(
                    "INVALID_ARGUMENT",
                    "Export requires an absolute output path and a supported format.",
                  )
                value = await runRuntimeOperation(
                  () => exportSkill(input, { ...options, output, format }),
                  options,
                )
                break
              }
              case "prepareGraph": {
                const prepared = Schema.decodeUnknownSync(PrepareInputSchema, {
                  onExcessProperty: "error",
                })(input)
                value = await runRuntimeOperation(() => prepareGraph(prepared, options), options)
                break
              }
              default:
                throw fail("INVALID_ARGUMENT", "Unknown consumption service operation.")
            }
            return { value, request_metrics: metrics }
          }),
        ),
      async (result) => {
        const selected = selectedArtifactReferences(result.value)
        if (!selected || !waiting()) return result
        const reservation = await distribution.reserve({
          ...selected.binding,
          artifacts: selected.artifacts,
          instance_id: consumer.instance_id as string,
          pid: consumer.pid as number,
        })
        return {
          ...result,
          local_reservation: {
            instance_id: consumer.instance_id as string,
            reservation_id: reservation.reservation_id,
            expires_at: reservation.expires_at,
          },
        }
      },
    )
  }

  const server = createServer((req, res) => {
    void handle(req, res)
  })
  async function handle(req: IncomingMessage, res: ServerResponse) {
    let id: unknown = null,
      method: unknown = null
    let handoff: ResultEnvelope["local_reservation"]
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined
    let terminal = false
    let closeAuthorization: (() => void) | undefined
    const foreground = new AbortController()
    res.once("close", () => {
      foreground.abort()
      closeAuthorization?.()
      if (handoff && !res.writableFinished) void distribution.release(handoff)
    })
    const write = (message: ConsumerServiceMessage): boolean => {
      if (res.destroyed || res.writableEnded || terminal) return false
      if (!res.headersSent) res.writeHead(200, { "content-type": "application/x-ndjson" })
      res.write(
        JSON.stringify({
          version: CONSUMER_SERVICE_VERSION,
          roots: paths.identity,
          id,
          method,
          ...message,
        }) + "\n",
      )
      return true
    }
    const send = (result: unknown, error?: unknown) => {
      closeAuthorization?.()
      if (res.destroyed || res.writableEnded || terminal) return
      const failure =
        error instanceof SkillsError
          ? { code: error.code, message: error.message, details: error.details }
          : { code: "SERVICE_FAILED", message: "The consumption service operation failed." }
      write(error ? { type: "error", error: failure } : { type: "result", result })
      terminal = true
      res.end()
    }
    try {
      if (req.method !== "POST" || req.url !== "/v2/consumer")
        throw fail("INVALID_ARGUMENT", "Unknown service endpoint.")
      let size = 0
      const chunks: Buffer[] = []
      for await (const chunk of req) {
        size += chunk.length
        if (size > 2 * 1024 * 1024)
          throw fail("INVALID_ARGUMENT", "The service request is too large.")
        chunks.push(chunk)
      }
      const body = property(JSON.parse(Buffer.concat(chunks).toString("utf8")))
      id = body.id
      method = body.method
      if (
        body.version !== CONSUMER_SERVICE_VERSION ||
        body.roots !== paths.identity ||
        typeof id !== "string" ||
        typeof method !== "string"
      )
        throw fail("SERVICE_PROTOCOL_MISMATCH", "The service and SDK roots or protocol differ.")
      if (
        !Number.isSafeInteger(body.deadline) ||
        Number(body.deadline) > Date.now() + consumerServiceWaitBudget(method)
      )
        throw fail(
          "INVALID_ARGUMENT",
          "The consumer service deadline is outside the supported operation budget.",
        )
      if (
        typeof body.can_authorize !== "boolean" ||
        (body.can_authorize && method !== "contentSearch")
      )
        throw fail(
          "INVALID_ARGUMENT",
          "Only a content-search request can declare authorization presentation.",
        )
      const deadline = Number(body.deadline)
      if (deadline <= Date.now())
        throw fail("SERVICE_WAIT_TIMEOUT", "The local service request arrived after its deadline.")
      deadlineTimer = setTimeout(() => {
        send(
          undefined,
          fail("SERVICE_WAIT_TIMEOUT", "The local service wait reached its deadline."),
        )
        foreground.abort()
      }, deadline - Date.now())
      deadlineTimer.unref()
      if (method === "status") {
        send(status())
        return
      }
      if (method === "results") {
        send({ results: summaries, projections: [...projections.values()] })
        return
      }
      if (method === "stop") {
        send({ stopping: true })
        void stop()
        return
      }
      if (body.credential !== (await serviceCredentialFingerprint(environment)))
        throw fail("SERVICE_SCOPE_MISMATCH", "The client and service credentials differ.")
      if (method === "sync") {
        configuration = await readConsumerServiceConfiguration(environment)
        const library = property(body.input).library
        const selected = typeof library === "string" ? [library] : configuration.libraries
        send({ results: await Promise.all(selected.map(syncLibrary)) })
        return
      }
      const onAuthorize = body.can_authorize
        ? async (presentation: McpAuthorizationRequest) => {
            if (foreground.signal.aborted || presentation.signal.aborted || terminal)
              throw fail("MCP_AUTH_CANCELLED", "The foreground authorization owner has closed.")
            if (closeAuthorization)
              throw fail(
                "SERVICE_PROTOCOL_MISMATCH",
                "A request already has an active authorization presentation.",
              )
            const presentationId = randomUUID()
            const close = () => {
              if (closeAuthorization !== close) return
              closeAuthorization = undefined
              presentation.signal.removeEventListener("abort", close)
              write({ type: "authorization-close", presentation_id: presentationId })
            }
            closeAuthorization = close
            presentation.signal.addEventListener("abort", close, { once: true })
            if (
              !write({
                type: "authorization-open",
                presentation_id: presentationId,
                url: presentation.url,
                deadline: presentation.deadline,
              })
            ) {
              close()
              throw fail(
                "MCP_AUTH_CANCELLED",
                "The foreground authorization connection has closed.",
              )
            }
            // A flushed event means presented. Core owns the callback listener,
            // credential commit, last-waiter cancellation and authorization epoch.
          }
        : undefined
      const result = await remoteOperation(
        method,
        body.input,
        () => !res.destroyed && !res.writableEnded && !foreground.signal.aborted,
        { signal: foreground.signal, deadline, onAuthorize },
      )
      handoff = result.local_reservation
      if (res.destroyed && handoff) await distribution.release(handoff)
      else send(result)
    } catch (error) {
      send(undefined, error)
    } finally {
      clearTimeout(deadlineTimer)
      closeAuthorization?.()
    }
  }
  function stop(): Promise<void> {
    if (stopPromise) return stopPromise
    stopped = true
    stopPromise = (async () => {
      if (timer) clearTimeout(timer)
      if (collectionTimer) clearTimeout(collectionTimer)
      for (const item of queued.splice(0))
        item.reject(fail("SERVICE_STOPPING", "The consumption service is stopping."))
      for (const controller of controllers) controller.abort()
      server.close()
      await Promise.allSettled([...active.values()].map((job) => job.done))
      await Promise.allSettled([...defaultWork.values()].map((work) => work.task))
      if (collecting) await collecting
      await persist()
      try {
        // A successor may bind this path as soon as the owner lock is released.
        await unlink(paths.socket).catch((error) => {
          if (property(error).code !== "ENOENT") throw error
        })
      } finally {
        lifetime.exec("ROLLBACK")
        lifetime.close()
      }
    })()
    return stopPromise
  }
  const signalStop = () => {
    void stop()
  }
  process.once("SIGINT", signalStop)
  process.once("SIGTERM", signalStop)
  try {
    await unlink(paths.socket).catch((error) => {
      if (property(error).code !== "ENOENT") throw error
    })
    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject)
      server.listen(paths.socket, () => {
        server.off("error", reject)
        resolveListen()
      })
    })
    await chmod(paths.socket, 0o600)
    await persist()
    const observe = async () => {
      if (stopped) return
      try {
        const nextConfiguration = await readConsumerServiceConfiguration(environment)
        if (stopped) return
        configuration = nextConfiguration
        serviceError = null
        const results = await Promise.allSettled(configuration.libraries.map(observeLibrary))
        if (stopped) return
        for (const result of results)
          if (result.status === "fulfilled") void installDefaults(result.value).catch(() => {})
      } catch (error) {
        if (!stopped) {
          serviceError = {
            code: String(property(error).code ?? "SERVICE_OBSERVATION_FAILED"),
            observed_at: Date.now(),
          }
        }
      } finally {
        if (!stopped) {
          await persist()
          if (!stopped) {
            collectAfterWork()
            timer = setTimeout(() => {
              void observe()
            }, configuration.observe_interval_ms)
            timer.unref()
          }
        }
      }
    }
    void observe().catch(() => {})
    await new Promise<void>((resolveClose) => server.once("close", resolveClose))
  } finally {
    process.off("SIGINT", signalStop)
    process.off("SIGTERM", signalStop)
    await stop()
  }
}
