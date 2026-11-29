import { Effect, Schema } from "effect"
import { fail, SkillsError } from "../../core/src/model.ts"
import { Notion } from "../../core/src/notion.ts"
import { withCurrentInvocationBudget } from "../../core/src/shared-current-invocation.ts"
import { validateCurrentSourceId } from "../../core/src/shared-current-source.ts"
import {
  CurrentSourceInputSchema,
  validateCurrentSourceInput,
} from "../../core/src/shared-current-source-input.ts"
import { CurrentSourceFileRequestSchema } from "../../core/src/shared-current-source-file-input.ts"
import { changeCurrentSourceFileAuthority } from "../../core/src/shared-current-source-file.ts"
import {
  changeCurrentSourceEnabled,
  removeCurrentSource,
} from "../../core/src/shared-current-source-lifecycle.ts"
import { queryCurrentSourceManagement } from "../../core/src/shared-current-source-management.ts"
import { applyCurrentSource } from "../../core/src/shared-current-source-write.ts"
import { loadSharedLibrary } from "../../core/src/shared-library.ts"
import { selectCurrentWriteMode } from "./current-write-options.ts"

const Positive = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
)
/** Business input only. Store, credentials, executable and generation belong to the manager. */
export const SourceAdministrationRequestSchema = Schema.Struct({
  library: Schema.String.check(
    Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u),
  ),
  operation_id: Schema.String,
  mode: Schema.Union([
    Schema.Literals(["apply", "resume"]),
    Schema.Struct({ kind: Schema.Literal("supersede"), operation_id: Schema.String }),
  ]),
  dry_run: Schema.Boolean,
  operation: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("apply"), declaration: CurrentSourceInputSchema }),
    Schema.Struct({
      kind: Schema.Literals(["refresh", "enable", "disable", "remove"]),
      sourceId: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literal("file"),
      sourceId: Schema.String,
      selection: CurrentSourceFileRequestSchema,
    }),
  ]),
  limits: Schema.optional(
    Schema.Struct({
      requests: Schema.optional(Positive),
      bytes: Schema.optional(Positive),
      duration_ms: Schema.optional(Positive),
    }),
  ),
})
export type SourceAdministrationRequest = typeof SourceAdministrationRequestSchema.Type

export function sourceAdministrationSourceId(input: SourceAdministrationRequest): string {
  return input.operation.kind === "apply"
    ? input.operation.declaration.definition.source_id
    : input.operation.sourceId
}

export function decodeSourceAdministrationRequest(value: unknown): SourceAdministrationRequest {
  try {
    const input = Schema.decodeUnknownSync(SourceAdministrationRequestSchema)(value, {
      onExcessProperty: "error",
    })
    selectCurrentWriteMode({
      operation: input.operation_id,
      resume: input.mode === "resume",
      supersede: typeof input.mode === "object" ? input.mode.operation_id : undefined,
      dryRun: input.dry_run,
    })
    validateCurrentSourceId(sourceAdministrationSourceId(input))
    return input.operation.kind === "apply"
      ? {
          ...input,
          operation: {
            ...input.operation,
            declaration: validateCurrentSourceInput(input.operation.declaration),
          },
        }
      : input
  } catch (error) {
    if (error instanceof SkillsError) throw error
    throw fail("INVALID_ARGUMENT", "Use one complete current Source administration request.")
  }
}

/** Both standalone commands and the fixed manager use the existing finite writers. */
export function runSourceAdministration(input: SourceAdministrationRequest) {
  return withCurrentInvocationBudget(
    Effect.gen(function* () {
      const library = yield* loadSharedLibrary(input.library)
      const intent = {
        operation_id: input.operation_id,
        mode: input.mode,
        dry_run: input.dry_run,
      }
      const operation = input.operation
      const result = yield* Effect.gen(function* () {
        switch (operation.kind) {
          case "apply":
            return yield* applyCurrentSource(library, {
              ...intent,
              declaration: operation.declaration,
            })
          case "refresh": {
            const current = yield* queryCurrentSourceManagement(library, operation.sourceId)
            if (current === undefined)
              return yield* Effect.fail(
                fail("CURRENT_SOURCE_MISSING", "No current Source has this stable identity.", {
                  source_id: operation.sourceId,
                  next: "Use source apply with a complete declaration to create this Source.",
                }),
              )
            return yield* applyCurrentSource(library, {
              ...intent,
              declaration: current.declaration,
            })
          }
          case "enable":
          case "disable":
            return yield* changeCurrentSourceEnabled(library, {
              ...intent,
              source_id: operation.sourceId,
              enabled: operation.kind === "enable",
            })
          case "remove":
            return yield* removeCurrentSource(library, {
              ...intent,
              source_id: operation.sourceId,
            })
          case "file":
            return yield* changeCurrentSourceFileAuthority(library, {
              ...intent,
              source_id: operation.sourceId,
              ...operation.selection,
            })
          default: {
            const exhaustive: never = operation
            return exhaustive
          }
        }
      })
      return { ...result, request_metrics: (yield* Notion).requestMetrics?.() }
    }),
    input.limits,
  ).pipe(Effect.map(({ result, budget }) => ({ ...result, budget })))
}
