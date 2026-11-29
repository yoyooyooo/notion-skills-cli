import { sourceManagerRecoveryDetails } from "../src/source-manager-recovery.ts"
import { expect, test } from "bun:test"
import {
  decodeSourceAdministrationRequest,
  sourceAdministrationSourceId,
  type SourceAdministrationRequest,
} from "../src/source-manager-administration.ts"

const input = {
  library: "00000000-0000-4000-8000-000000000001",
  operation_id: "admin-request",
  mode: "apply",
  dry_run: false,
  operation: {
    kind: "file",
    sourceId: "team-skills",
    selection: {
      source_path: "skills/memory/SKILL.md",
      skill_id: "memory",
      file_id: "memory-main",
      action: { kind: "takeover", to: "native" },
    },
  },
} satisfies SourceAdministrationRequest

test("admin admission retains exact authority selection, finite intent controls and caller budgets", () => {
  expect(decodeSourceAdministrationRequest(input)).toEqual(input)
  const modes: readonly SourceAdministrationRequest["mode"][] = [
    "apply",
    "resume",
    { kind: "supersede", operation_id: "old-intent" },
  ]
  for (const mode of modes) {
    const request = { ...input, mode, limits: { requests: 30, bytes: 4096, duration_ms: 2000 } }
    expect(decodeSourceAdministrationRequest(request)).toEqual(request)
  }
  for (const kind of ["refresh", "enable", "disable", "remove"]) {
    const request = decodeSourceAdministrationRequest({
      ...input,
      operation: { kind, sourceId: "team-skills" },
      dry_run: true,
    })
    expect(sourceAdministrationSourceId(request)).toBe("team-skills")
  }
})

test("apply scope comes from the complete admitted declaration, never a separate caller identity", () => {
  const declaration = {
    version: 1,
    definition: {
      version: 1,
      source_id: "declared-source",
      name: "Declared source",
      description: "Exact current declaration",
      enabled: true,
      policy: "manual",
      adapter: { type: "git", url: "https://github.com/example/skills", ref: "main" },
      selection: { roots: ["skills"], include: [], exclude: [], mapping: {} },
      options: {},
    },
    contributions: [],
  }
  const request = { ...input, operation: { kind: "apply", declaration } }
  expect(sourceAdministrationSourceId(decodeSourceAdministrationRequest(request))).toBe(
    "declared-source",
  )
  expect(() =>
    decodeSourceAdministrationRequest({
      ...request,
      operation: { ...request.operation, sourceId: "allowed-other-source" },
    }),
  ).toThrow()
  expect(() =>
    decodeSourceAdministrationRequest({
      ...request,
      operation: { kind: "apply", input: "/client/source.json" },
    }),
  ).toThrow()
})

test("manager business admission rejects execution overrides, malformed targets and invalid intent combinations", () => {
  for (const extra of [
    { env: { NOTION_API_TOKEN: "client-value" } },
    { store_root: "/client/store" },
    { command: "/client/writer" },
    { credential: "/client/secret" },
    { execution_id: "a".repeat(64) },
  ])
    expect(() => decodeSourceAdministrationRequest({ ...input, ...extra })).toThrow()
  for (const changed of [
    { library: "client-alias" },
    { operation_id: "invalid operation" },
    { dry_run: true, mode: "resume" },
    { dry_run: true, mode: { kind: "supersede", operation_id: "old" } },
    { mode: { kind: "supersede", operation_id: input.operation_id } },
    { operation: { ...input.operation, sourceId: "snapshot-legacy" } },
    {
      operation: {
        ...input.operation,
        selection: { ...input.operation.selection, source_path: "../outside" },
      },
    },
    {
      operation: {
        ...input.operation,
        selection: { ...input.operation.selection, action: { kind: "takeover", to: "source" } },
      },
    },
    { limits: { requests: 0 } },
    { limits: { bytes: Number.MAX_SAFE_INTEGER + 1 } },
    { limits: { duration_ms: -1 } },
    { limits: { extra: 1 } },
  ])
    expect(() => decodeSourceAdministrationRequest({ ...input, ...changed })).toThrow()
})

test("recovery projection keeps bounded public identities and rejects arbitrary or malformed detail values", () => {
  expect(
    sourceManagerRecoveryDetails({
      operation_id: "older-intent",
      owner: { kind: "source", id: "team-skills" },
      next: "reconcile_current",
      requested_operation_id: "new-intent",
      requested_source_id: "team-skills",
      child: {
        operation_id: "child-intent",
        owner: { kind: "skill", id: "memory" },
        secret: "hidden",
      },
      env: { NOTION_API_TOKEN: "hidden" },
      budget: { limits: { requests: 5 }, secret: "hidden" },
      required_input: "x".repeat(4097),
    }),
  ).toEqual({
    operation_id: "older-intent",
    owner: { kind: "source", id: "team-skills" },
    next: "reconcile_current",
    requested_operation_id: "new-intent",
    requested_source_id: "team-skills",
    child: { operation_id: "child-intent", owner: { kind: "skill", id: "memory" } },
  })
})
