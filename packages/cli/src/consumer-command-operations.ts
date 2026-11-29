import { Effect, Option } from "effect"
import { resolve } from "node:path"
import { SkillsError, fail } from "../../core/src/model.ts"
import { type ConsumeInput, type ConsumeResult } from "../../core/src/consumer-model.ts"
import { prepareGraph as corePrepareGraph } from "../../core/src/graph-prepare.ts"
import { listViews as coreListViews } from "../../core/src/views.ts"
import { exportSkill as coreExportSkill } from "../../core/src/export.ts"
import { resolveSkillRef as coreResolveSkillRef } from "../../core/src/snapshot.ts"
import { CommandMetrics } from "./command-metrics.ts"
import { runOfflineRuntimeOperation, type OperationOptions } from "./operation-runtime.ts"
import * as sdk from "./sdk.ts"
import { installedOperation, readFixedSelection } from "./consumer-handoff.ts"
import { parseTarget } from "../../core/src/ref.ts"
import { consumeTargetEffect } from "./service-operations.ts"

function operation<A>(run: (options: OperationOptions) => Promise<A>) {
  return Effect.gen(function* () {
    const reporter = yield* Effect.serviceOption(CommandMetrics)
    return yield* Effect.tryPromise({
      try: (signal) =>
        run({
          signal,
          onRequestMetrics: (snapshot) => {
            if (Option.isSome(reporter))
              reporter.value.select(snapshot === null ? undefined : () => snapshot)
          },
        }),
      catch: (error) =>
        error instanceof SkillsError
          ? error
          : fail("SERVICE_FAILED", "The consumption operation failed.", { cause: String(error) }),
    })
  })
}
export const listSkills = (options: sdk.ListSkillsOptions) =>
  operation((runtime) => sdk.listSkills({ ...options, ...runtime }))
export const readSkill = (target: string, options: sdk.ReadSkillOptions) =>
  operation((runtime) => sdk.readSkill(target, { ...options, ...runtime }))
export const listSkill = (target: string, options: sdk.ListSkillOptions) =>
  operation((runtime) => sdk.listSkill(target, { ...options, ...runtime }))
export const listViews = (options: Parameters<typeof coreListViews>[0] = {}) =>
  operation((runtime) =>
    options.offline
      ? runOfflineRuntimeOperation(() => coreListViews(options), runtime)
      : sdk.serviceConsumerOperation<Effect.Success<ReturnType<typeof coreListViews>>>(
          "listViews",
          undefined,
          { ...options, ...runtime },
        ),
  )
export const exportSkill = (target: string, options: Parameters<typeof coreExportSkill>[1]) =>
  operation((runtime) => {
    const selected = { ...options, output: resolve(options.output) }
    const acquire = () =>
      sdk.serviceConsumerOperation<Effect.Success<ReturnType<typeof coreExportSkill>>>(
        "exportSkill",
        target,
        { ...selected, ...runtime },
      )
    return selected.offline || parseTarget(target).snapshot !== undefined
      ? readFixedSelection(
          (local) =>
            runOfflineRuntimeOperation(
              () => coreExportSkill(target, { ...selected, offline: true }),
              local,
            ),
          selected.offline ? undefined : acquire,
          runtime,
        )
      : acquire()
  })
export const resolveSkillRef = (from: string, relative: string) =>
  operation((runtime) =>
    runOfflineRuntimeOperation(
      () => coreResolveSkillRef(from, relative, { offline: true }),
      runtime,
    ),
  )
export const prepareGraph = (
  input: Parameters<typeof corePrepareGraph>[0],
  options: Parameters<typeof corePrepareGraph>[1] = {},
) =>
  operation((runtime) =>
    input.freshness?.policy === "offline"
      ? installedOperation(
          () =>
            runOfflineRuntimeOperation(() => corePrepareGraph(input, options), {
              ...options,
              ...runtime,
            }),
          runtime,
        )
      : sdk.serviceConsumerOperation<Effect.Success<ReturnType<typeof corePrepareGraph>>>(
          "prepareGraph",
          input,
          { ...options, ...runtime },
        ),
  )
export const consumeTarget = (
  selector: string,
  freshness: ConsumeInput["freshness"],
  options: sdk.ConsumeOptions = {},
) =>
  operation((runtime) =>
    freshness?.policy === "offline"
      ? installedOperation(
          () =>
            runOfflineRuntimeOperation(() => consumeTargetEffect(selector, freshness, options), {
              ...options,
              ...runtime,
            }),
          runtime,
        )
      : sdk.serviceConsumerOperation<ConsumeResult>(
          "consumeTarget",
          { selector, freshness },
          { ...options, ...runtime },
        ),
  )
