import { Effect } from "effect"
import { fail, SkillsError } from "./model.ts"

/** Execution limits never change the selected graph, its version vector or its purpose. */
export type PrepareExecutionOptions = {
  readonly queueBudgetMs?: number
  readonly timeBudgetMs?: number
}

export function normalizePrepareExecution(
  options: PrepareExecutionOptions = {},
): PrepareExecutionOptions {
  if (
    options === null ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    Object.keys(options).some((key) => !["queueBudgetMs", "timeBudgetMs"].includes(key))
  )
    throw fail("INVALID_ARGUMENT", "Invalid preparation execution policy.")
  for (const key of ["queueBudgetMs", "timeBudgetMs"] as const) {
    const value = options[key]
    if (
      value !== undefined &&
      (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647)
    )
      throw fail("INVALID_ARGUMENT", `${key} requires a positive duration in milliseconds.`)
  }
  return {
    ...(options.queueBudgetMs === undefined ? {} : { queueBudgetMs: options.queueBudgetMs }),
    ...(options.timeBudgetMs === undefined ? {} : { timeBudgetMs: options.timeBudgetMs }),
  }
}

export const prepareRequestPolicy = (execution: PrepareExecutionOptions) => ({
  ...(execution.queueBudgetMs === undefined ? {} : { queueBudgetMs: execution.queueBudgetMs }),
})

export function withPrepareExecution<A, R>(
  effect: Effect.Effect<A, SkillsError, R>,
  execution: PrepareExecutionOptions,
) {
  if (execution.timeBudgetMs === undefined) return effect
  return effect.pipe(
    Effect.timeout(execution.timeBudgetMs),
    Effect.mapError((error) =>
      error instanceof SkillsError
        ? error
        : fail(
            "PREPARE_TIME_BUDGET",
            "Preparation was cancelled after its execution time budget.",
            {
              deferred: true,
              time_budget_ms: execution.timeBudgetMs,
            },
          ),
    ),
  )
}
