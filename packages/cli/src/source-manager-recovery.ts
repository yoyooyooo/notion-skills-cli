import { Schema } from "effect"
import { property } from "../../core/src/model.ts"
import type { RequestBudgetSnapshot } from "../../core/src/request-budget.ts"
import { CurrentOperationOwnerSchema } from "../../core/src/shared-current-operation.ts"
import { CurrentSourceIdSchema } from "../../core/src/shared-current-file.ts"
import { CurrentSourceFileRequestSchema } from "../../core/src/shared-current-source-file-input.ts"

const Identity = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/u))
const Page = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u),
)
const Hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u))
const Count = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
)
const Positive = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
)
const Text = Schema.String.check(Schema.isMaxLength(4096))
const Budget: Schema.Codec<RequestBudgetSnapshot> = Schema.Struct({
  limits: Schema.Struct({ requests: Positive, bytes: Positive, duration_ms: Positive }),
  attempts: Count,
  request_bytes: Count,
  response_bytes: Count,
  elapsed_ms: Schema.Number.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
  ),
  exhausted: Schema.NullOr(Schema.Literals(["requests", "bytes", "duration"])),
  byte_overshoot: Count,
  byte_policy: Schema.Literal("finish_admitted_response"),
  byte_units: Schema.Literal("payload_bytes_excluding_http_tls_framing"),
  maximum_in_flight: Schema.Literal(1),
})
const fields = {
  operation_id: Identity,
  owner: CurrentOperationOwnerSchema,
  source_id: CurrentSourceIdSchema,
  source_page_id: Schema.NullOr(Page),
  skill_id: Identity,
  skill_page_id: Schema.NullOr(Page),
  input_sha256: Hash,
  source_action: Text,
  source_request: CurrentSourceFileRequestSchema,
  enabled: Schema.Boolean,
  next: Text,
  required_input: Text,
  required_state: Text,
  action: Text,
  replay: Schema.Literals(["never", "idempotent"]),
  budget: Budget,
  phase: Schema.Literals(["not_dispatched", "outcome_unknown"]),
  request_id: Identity,
  requested_operation_id: Identity,
  requested_source_id: CurrentSourceIdSchema,
}

/** Retain the public recovery contract without forwarding arbitrary error data. */
export function sourceManagerRecoveryDetails(value: unknown): Record<string, unknown> {
  const select = (value: unknown) => {
    const details = property(value),
      selected: Record<string, unknown> = {}
    for (const [key, schema] of Object.entries(fields)) {
      if (details[key] === undefined) continue
      try {
        selected[key] = Schema.decodeUnknownSync(schema)(details[key], {
          onExcessProperty: "error",
        })
      } catch {
        // An unknown diagnostic field must not hide the other valid recovery identities.
      }
    }
    return selected
  }
  const selected = select(value)
  const child = select(property(value).child)
  if (Object.keys(child).length !== 0) selected.child = child
  return selected
}
