#!/usr/bin/env python3
"""Replay current formal guards in retained, isolated source/dependency fixtures."""
from pathlib import Path
import argparse, hashlib, json, shutil, subprocess, sys, time
from formal_mutation_result import failed_assertion, immutable_runtime_scope_failures
from formal_source_identity import source_identity

parser = argparse.ArgumentParser()
parser.add_argument("--suite", choices=["request-engine", "current-lifecycle", "notion-mcp-auth", "notion-mcp-search", "skill-reference"], required=True)
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("--case", action="append", default=[], help="Run named reviewed cases; omit for the full suite")
args = parser.parse_args()
repo = Path(__file__).resolve().parents[1]
assert args.out.is_absolute(), "--out must be an owned absolute path"
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=False)
coverage_path = repo / "verification/models" / args.suite / "coverage.json"
coverage = json.loads(coverage_path.read_text())
shutil.copy2(coverage_path, out / "coverage.json")
shutil.copy2(Path(__file__), out / "check-formal-mutations.py")
classifier_path = Path(__file__).with_name("formal_mutation_result.py")
shutil.copy2(classifier_path, out / classifier_path.name)
identity_path = Path(__file__).with_name("formal_source_identity.py")
shutil.copy2(identity_path, out / identity_path.name)
sha = lambda value: hashlib.sha256(value).hexdigest()
for name, expected in coverage["files"].items():
    assert sha((repo / name).read_bytes()) == expected, f"Review source correspondence first: {name}"
identity_files = dict(coverage["files"])
for path in [coverage_path, Path(__file__), classifier_path, identity_path]:
    identity_files[str(path.relative_to(repo))] = sha(path.read_bytes())
identity = source_identity(repo, identity_files)

fixture = out / "fixture"
fixture.mkdir()
for name in ["package.json", "tsconfig.json", "bun.lock", "vitest.config.ts"]:
    if (repo / name).exists():
        shutil.copy2(repo / name, fixture / name)
shutil.copytree(repo / "packages", fixture / "packages",
                ignore=shutil.ignore_patterns("node_modules", "dist", ".cache", ".DS_Store"), symlinks=True)
(fixture / "scripts").mkdir()
shutil.copy2(repo / "scripts/sdk-source-fixture.mjs", fixture / "scripts/sdk-source-fixture.mjs")
modules = fixture / "node_modules"
modules.mkdir()
shutil.copytree((repo / "node_modules/effect").resolve(), modules / "effect", symlinks=False)

def link_dependencies(source, destination):
    destination.mkdir(exist_ok=True)
    for entry in source.iterdir():
        if entry.name.startswith(".") or entry.name == "effect":
            continue
        target = destination / entry.name
        if entry.name.startswith("@"):
            link_dependencies(entry, target)
            continue
        resolved = entry.resolve()
        if resolved.is_relative_to(repo / "packages"):
            resolved = fixture / resolved.relative_to(repo)
        if not target.exists():
            target.symlink_to(resolved, target_is_directory=entry.is_dir())

link_dependencies(repo / "node_modules", modules)
for package in (repo / "packages").iterdir():
    local = package / "node_modules"
    if local.is_dir():
        destination = fixture / package.relative_to(repo) / "node_modules"
        link_dependencies(local, destination)
        (destination / "effect").symlink_to(modules / "effect", target_is_directory=True)

cache = "node_modules/effect/dist/Cache.js"
coalescing = "packages/core/src/shared-read-coalescing.ts"
transport = "packages/core/src/notion.ts"
scheduler = "packages/core/src/notion-request-scheduler.ts"
budget = "packages/core/src/request-budget.ts"
shared_test = "packages/core/test/shared-read-coalescing.test.ts"
notion_test = "packages/core/test/notion.test.ts"
budget_test = "packages/core/test/request-budget.test.ts"
contract_test = "packages/core/test/request-engine-contract.test.ts"
immutable = "packages/core/src/shared-immutable-read.ts"
immutable_test = "packages/core/test/shared-immutable-read.test.ts"
current_resource = "packages/core/src/shared-current-resource.ts"
sdk_test = "packages/core/test/sdk-immutable-read.node.test.ts"

request_cases = [
    ("surviving-waiter", cache,
     [("if (this.awaiters > 0 || this.fiber.pollUnsafe()) return effect.void;",
       "if (this.fiber.pollUnsafe()) return effect.void;")],
     shared_test, "cancelling the", "SurvivingWaiterKeepsProducer"),
    ("last-owner-release", cache,
     [("if (this.awaiters > 0 || this.fiber.pollUnsafe()) return effect.void;",
       "if (true) return effect.void;")],
     shared_test, "last cancelled waiter", "LastWaiterReleasesProducer"),
    ("scope-key", coalescing,
     [("JSON.stringify([request.key, request.method, request.path, request.content ?? null])",
       'JSON.stringify(["same-scope", request.method, request.path, request.content ?? null])')],
     shared_test, "credential/body identity", "ScopeIsolated"),
    ("invocation-budget-key", transport,
     [("...(budget === undefined ? [] : [budget.identity]),", "...[],")],
     contract_test, "FV07 a shared key", "BudgetIsolated"),
    ("queue-budget-key", transport,
     [("options?.queueBudgetMs ?? NOTION_ADMISSION_BUDGET_MS,", "NOTION_ADMISSION_BUDGET_MS,")],
     notion_test, "incompatible queue budgets", "QueueBudgetIsolated"),
    ("service-local-cache", coalescing,
     [("export function makeSharedReadCoalescer(", "let reusedCache\n\nexport function makeSharedReadCoalescer("),
      ("const cache = yield* Cache.make({", "const cache = reusedCache ?? (yield* Cache.make({"),
      ("    })\n    return {\n      run:", "    }))\n    reusedCache = cache\n    return {\n      run:")],
     shared_test, "separate service instances", "ServiceIsolated"),
    ("settled-result-ttl", coalescing,
     [("timeToLive: 0,", "timeToLive: 60_000,")],
     shared_test, "completed success", "SettledResultNotReused"),
    ("late-cleanup-entry-identity", cache,
     [("if (Option.isSome(current) && current.value === entry) {", "if (Option.isSome(current)) {")],
     shared_test, "abandoned producer", "ReplacementSurvivesOldCleanup"),
    ("immutable-runtime-scope", current_resource,
     [("import { Clock, Effect, FileSystem, Option, Schema, Stream }", "import { Clock, Crypto, Effect, FileSystem, Option, Schema, Stream }"),
      ("detached.run(read),", "read.pipe(Effect.provideService(Notion, api), Effect.provideService(Crypto.Crypto, yield* Crypto.Crypto), Effect.provideService(HttpClient.HttpClient, yield* HttpClient.HttpClient)),")],
     sdk_test, "two service operation runtimes", "SurvivingWaiterKeepsProducer"),
    ("immutable-admission-capacity", immutable,
     [("active >= limits.entries ||", "false ||"),
      ("admittedBytes + bytes > limits.bytes", "false")],
     immutable_test, "admission bounds new shared producers", "SharedAdmissionBounded"),
    ("immutable-cleanup-capacity", immutable,
     [("if (!selected.started) finish()", "finish()")],
     immutable_test, "a cancelled producer holds its capacity", "SharedAdmissionBounded"),
    ("cooldown-admission", scheduler,
     [("if (!decision.admitted) {", "if (false && !decision.admitted) {")],
     contract_test, "FV07 cooled queue", "CooldownBeforeAdmission"),
    ("queue-deadline", scheduler,
     [("const deadline = queueDeadline < operationDeadline ? queueDeadline : operationDeadline",
       "const deadline = operationDeadline")],
     notion_test, "incompatible queue budgets", "CallerDeadlineRespected"),
    ("invocation-deadline", transport,
     [("const budget = Option.getOrUndefined(yield* Effect.serviceOption(RequestBudget))",
       "const budget = undefined")],
     budget_test, "queue waits consume deadline", "CallerDeadlineRespected"),
    ("attempt-count", budget,
     [("if (attempts >= limits.requests)", "if (false && attempts >= limits.requests)")],
     budget_test, "request budget stops a real retry", "AttemptBudgetRespected"),
    ("unknown-mutation-retry", transport,
     [("? isRetryableNotionWriteRejection(details)", "? true")],
     contract_test, "FV07 an uncertain mutation", "UnknownMutationNeverRetried"),
    ("network-permit-release", scheduler,
     [("? yield* permits.withPermitsIfAvailable(1)(take)",
       "? (yield* permits.take(1), Option.some(yield* take))")],
     contract_test, "FV07 cooled queue", "NoPermitDuringQueueOrBackoff"),
    ("queue-lease-release", scheduler,
     [("if (state.remove) yield* state.remove(ticket.id)",
       "if (false && state.remove) yield* state.remove(ticket.id)")],
     contract_test, "FV07 cooled queue", "CancelledQueueReleasesLease"),
    ("attempt-timeout", transport,
     [("Effect.timeout(timeoutMs),", "(effect) => effect,")],
     contract_test, "FV07 a single HTTP", "AttemptDeadlineRespected"),
]
operation = "packages/core/src/shared-current-operation.ts"
operation_test = "packages/core/test/shared-current-operation.test.ts"
source_sync = "packages/core/src/shared-current-source-sync.ts"
source_sync_test = "packages/core/test/shared-current-source-sync-guards.test.ts"
# Both the local pipeline and the original remote Source intent reject a new
# decision. This is deliberately a compound mutation, not one absent guard.
source_pending_bypass = [
    ('if (pending !== undefined) {\n      if (!preservesSharedLibraryBindings(pending.library, library))',
     'if (false && pending !== undefined) {\n      if (!preservesSharedLibraryBindings(pending.library, library))'),
    ('parent !== undefined &&\n      (own?.phase !== "content" ||',
     'false && parent !== undefined &&\n      (own?.phase !== "content" ||'),
]
lifecycle_cases = [
    ("distribution-complete-files", "packages/core/src/local-distribution.ts",
     [("          complete: true,\n        })\n        if (installed.manifest.record.id", "          complete: false,\n        })\n        if (installed.manifest.record.id")],
     "packages/core/test/local-distribution.node.test.ts",
     "Default requires every real file", "CompleteGraphBeforeServing"),
    ("distribution-required-basis", "packages/core/src/local-distribution.ts",
     [("current.target !== observation.target ||\n            current.generation !== observation.generation ||",
       "false ||")],
     "packages/core/test/local-distribution.node.test.ts",
     "Requires observations participate", "NoLatePublication"),
    ("distribution-candidate-expiry", "packages/core/src/local-distribution.ts",
     [("reservation.expires_at === null || reservation.expires_at <= Date.now()", "false")],
     "packages/core/test/local-distribution.node.test.ts",
     "expired unaccepted candidates clear atomically", "ExpiredCandidateCannotCommit"),
    ("distribution-live-pin", "packages/core/src/local-distribution.ts",
     [("const retain = closed === null || now - closed < recovery", "const retain = now - value.updated_at < recovery")],
     "packages/core/test/local-distribution.node.test.ts",
     "live and suspended clients are never expired", "ProtectedContentExists"),
    ("distribution-exit-window", "packages/core/src/local-distribution.ts",
     [("value.closed_at ?? (confirmedDead ? now : null)", "value.closed_at ?? (confirmedDead ? value.updated_at : null)")],
     "packages/core/test/local-distribution.node.test.ts",
     "live and suspended clients are never expired", "ProtectedContentExists"),
    ("distribution-actual-s", "packages/core/src/local-distribution.ts",
     [("if (parts.length === 2 && parts[1] === \"tree\" && validId(parts[0] ?? \"\"))", "if (false)")],
     "packages/core/test/local-distribution.node.test.ts",
     "unfinished management operations and actual lagging S", "ProtectedContentExists"),
    ("source-member-capability", "packages/core/src/shared-current-source-input.ts",
     [('    input.patch !== undefined ||\n'
       '    input.member_patches?.[memberKey] !== undefined ||\n'
       '    (representation !== undefined && representation !== "regular_git")',
       '    false')],
     "packages/core/test/shared-source-directory.test.ts",
     "registered member capability retains a legacy", "UnsupportedIsBlocked"),
    ("source-member-cache-version", "packages/core/src/shared-source-materialization-state.ts",
     [("version: Schema.Literal(SOURCE_MEMBER_CACHE_VERSION),", "version: Schema.Number,")],
     "packages/core/test/candidate-snapshot.node.test.ts",
     "one current candidate slot rejects crossed address", "CurrentCandidatesRequireV2"),
    ("source-member-cache-address", "packages/core/src/shared-source-materialization-state.ts",
     [("key !== sourceMemberCacheKey(value.scope, value.library_id)", "false")],
     "packages/core/test/candidate-snapshot.node.test.ts",
     "one current candidate slot rejects crossed address", "CurrentCacheHasExactAddress"),
    ("current-files-complete-pagination", "packages/core/src/shared-current-index.ts",
     [("if (!page.has_more) break", "if (true) break")],
     "packages/core/test/shared-current-evidence.node.test.ts",
     "partial Files pagination cannot publish empty membership or replace the previous complete fact",
     "FullClosureEvidence"),
    ("current-evidence-publication-fence", "packages/core/src/sqlite-state.ts",
     [("if (!(yield* evidenceMatches(evidence, property(value).record_identity as string)))",
       "if (false && !(yield* evidenceMatches(evidence, property(value).record_identity as string)))")],
     "packages/core/test/current-evidence.node.test.ts",
     "guarded current publication rejects a newly known change and preserves the prior observation",
     "PublicationFence"),
    ("current-evidence-closure-fence", "packages/core/src/graph-prepare.ts",
     [("yield* assertCurrentEvidenceSet(currentReadSets)",
       "void currentReadSets")],
     "packages/core/test/current-evidence.node.test.ts",
     "graph preparation rejects a root change after the Required node reaches its derived directory",
     "KnownChangeWins"),
    ("source-ref-late-result-return", "packages/core/src/shared-source-ref-cache.ts",
     [("if (latest !== undefined && latest.generation > generation) {",
       "if (false && latest !== undefined && latest.generation > generation) {")],
     "packages/core/test/shared-source-ref-cache.node.test.ts",
     "a late real Git result cannot overwrite or return ahead of a newer accepted observation",
     "NoOldResultPublication"),
    ("library-root-intent-before-create", "packages/core/src/shared-library-initialization.ts",
     [('                  yield* save({ ...current, in_flight: marker })', '                  void marker')],
     "packages/core/test/library-lifecycle-guards.test.ts",
     "root CREATE sees its independent original intent", "IntentBeforeRootCreate"),
    ("library-unknown-root-replay", "packages/core/src/shared-library.ts",
     [('"create:root",\n                "never",', '"create:root",\n                "idempotent",')],
     "packages/core/test/shared-library.test.ts",
     "unknown root CREATE is observed", "UnknownCreateNeverReplayed"),
    ("library-known-root-replacement", "packages/core/src/shared-library.ts",
     [('if (knownRoot !== null && parent !== knownRoot)', 'if (false && knownRoot !== null && parent !== knownRoot)')],
     "packages/core/test/shared-library.test.ts",
     "a known root cannot be replaced", "KnownBindingsNeverRebound"),
    ("library-requested-root", "packages/core/src/shared-library.ts",
     [('if (library.library_id !== id)', 'if (false && library.library_id !== id)')],
     "packages/core/test/library-lifecycle-guards.test.ts",
     "a requested root cannot borrow", "ReadyIdentityIsRequestedRoot"),
    ("library-physical-table-parent", "packages/core/src/shared-library.ts",
     [('property(db.parent).page_id !== expectedParent ||', 'false ||')],
     "packages/core/test/library-lifecycle-guards.test.ts",
     "unchanged declarations cannot conceal a moved Files database", "ReadyTablesHaveDirectRoot"),
    ("library-physical-data-source-parent", "packages/core/src/shared-library.ts",
     [('ds.in_trash === true || property(ds.parent).database_id !== id)', 'ds.in_trash === true)')],
     "packages/core/test/library-lifecycle-guards.test.ts",
     "unchanged declarations cannot conceal a foreign Files data-source parent", "ReadyDataSourcesBelongToTables"),
    ("library-complete-readback", "packages/core/src/shared-library.ts",
     [('yield* inspectLibrary(library, children)', 'void inspectLibrary(library, children)')],
     "packages/core/test/library-lifecycle-guards.test.ts",
     "a descriptor cannot become Ready before the Sources schema", "ReadyHasCompleteReadback"),
    ("library-complete-root-inventory", "packages/core/src/shared-library.ts",
     [('if (!page.has_more) return found', 'if (true || !page.has_more) return found')],
     "packages/core/test/library-lifecycle-guards.test.ts",
     "Library discovery checks later root pages", "ReadyHasCompleteReadback"),
    ("library-pending-address", operation,
     [('canonicalSharedJson([library.library_id, owner.kind, owner.id])',
       'canonicalSharedJson([library.library_id, dataSourceId, owner.kind, owner.id])')],
     "packages/core/test/shared-current-write.test.ts",
     "same-root table replacement cannot hide", "PendingLookupIsStable"),
    ("library-pending-frozen-binding", operation,
     [('            pending.library_id !== library.library_id ||\n            !preservesSharedLibraryBindings(pending.library, library) ||\n            pending.record_id !== recordId)',
       '            pending.library_id !== library.library_id ||\n            pending.record_id !== recordId)')],
     "packages/core/test/shared-current-write.test.ts",
     "same-root table replacement cannot hide", "FrozenOperationTarget"),
    ("library-import-pending-address", "packages/core/src/shared-current-import-plan.ts",
     [('currentImportPlanAddressInput({\n        scope,\n        library_id: library.library_id,\n        operation_id: request.operation_id,\n      })',
       'canonicalSharedJson([scope, library.library_id, library.skills.data_source_id, request.operation_id])')],
     "packages/core/test/shared-current-import-plan.test.ts",
     "an unfinished import stays discoverable", "PendingLookupIsStable"),
    ("library-import-sqlite-address", "packages/core/src/sqlite-state.ts",
     [('digest(currentImportPlanAddressInput(next))',
       'digest(JSON.stringify([next.scope, next.library_id, next.skills_data_source_id, next.operation_id]))')],
     "packages/core/test/shared-current-import-plan.node.test.ts",
     "real Store import plans survive restart at the same root", "PendingLookupIsStable"),
    ("library-sqlite-frozen-binding", "packages/core/src/sqlite-state.ts",
     [('                        currentIntentIdentity(row.library),\n', '')],
     "packages/core/test/shared-current-operation.node.test.ts",
     "real Store freezes Source ownership and context plus the child parent binding", "FrozenOperationTarget"),
    ("library-profile-frozen-binding", "packages/core/src/shared-profile.ts",
     [('if (!preservesSharedLibraryBindings(saved.library, library))',
       'if (false && !preservesSharedLibraryBindings(saved.library, library))')],
     "packages/core/test/shared-profile-binding.node.test.ts",
     "real Store Profile recovery cannot consume an unknown CREATE", "FrozenOperationTarget"),
    ("library-profile-physical-readback", "packages/core/src/shared-profile.ts",
     [('yield* assertSharedLibraryBinding(library)', 'void assertSharedLibraryBinding(library)')],
     "packages/core/test/shared-profile-binding.node.test.ts",
     "real Store Profile recovery cannot consume an unknown CREATE", "FrozenOperationTarget"),
    ("library-profile-stable-fence", "packages/core/src/shared-profile.ts",
     [('`profile:${library.library_id}:${requested.payload.profile_id}`',
       '`profile:${library.records.data_source_id}:${requested.payload.profile_id}`')],
     "packages/core/test/shared-profile-binding.node.test.ts",
     "a Profile owner keeps the same local fence", "FrozenOperationTarget"),
    ("current-read-final-fence", "packages/core/src/shared-snapshot.ts",
     [("rootFact?.fingerprint !== finalRootFact?.fingerprint ||", "false ||"),
      ("consumptionFence(finalIndex, finalConsumption) !== consumptionFence(index, consumption)",
       "false")],
     "packages/core/test/shared-current-snapshot.test.ts",
     "a writer starting or completing during body reads", "NoMixedCurrentPublication"),
    ("non-content-owner-activation", operation,
     [('const projection = "projection" in intent', 'const projection = false')],
     operation_test, "generated bodies use one finite intent", "NonContentPreservesReadiness"),
    ("unknown-product-action-replay", operation,
     [('if (active !== null)', 'if (false && active !== null)')],
     operation_test, "unknown absent append is never replayed", "UnknownNonIdempotentNeverRepeated"),
    ("non-content-completion-owner", operation,
     [('if (preserveReadyOwner && state.state !== "ready")',
       'if (false && preserveReadyOwner && state.state !== "ready")')],
     operation_test, "an owner becoming unready during projection", "NonContentCompletionQualified"),
    ("source-sync-projection-scope", "packages/core/src/shared-current-source-write.ts",
     [("const targetFence = assertCurrentSourceTargetsAvailable(\n      library,\n      affected,\n      intent,",
       "const targetFence = assertCurrentSourceTargetsAvailable(\n      library,\n      prepared.targets.map((target) => target.skill_id),\n      intent,")],
     source_sync_test,
     "Source sync guard fences the removed owner", "AllAffectedProjectionsSettledBeforeSourceWrite"),
    ("source-sync-pending-before-decision", source_sync, source_pending_bypass,
     source_sync_test, "Source sync guard keeps an unknown ready PATCH pending",
     "PendingResolvedBeforeDecision"),
    ("source-sync-frozen-observation", source_sync,
     [('      exactCommit: observed.observation.resolved_commit,\n', '')],
     source_sync_test, "Source sync guard freezes the observed commit",
     "FrozenCommitPreserved"),
    ("source-sync-configuration-receipt", source_sync,
     [('previous.configuration_sha256 === observed.configuration_sha256 &&', 'true &&')],
     source_sync_test, "Source sync guard reconciles changed configuration",
     "ConfigurationBoundToNoop"),
    ("source-sync-owned-generation", source_sync,
     [('pending.manager_id !== command.manager_id ||\n        pending.execution_id !== command.execution_id',
       'false')],
     source_sync_test, "Source sync guard refuses a different manager or execution",
     "OnlyAuthorizedIntentResumed"),
    ("source-unknown-idempotent-value", operation,
     [('if (!settled && payload.in_flight?.replay === "idempotent")',
       'if (false && !settled && payload.in_flight?.replay === "idempotent")')],
     operation_test, "unknown idempotent action visible is neither replayed",
     "OriginalSettlementIsCausal"),
    ("source-unknown-idempotent-replay", operation,
     [('if (!settled && payload.in_flight?.replay === "idempotent")',
       'if (false && !settled && payload.in_flight?.replay === "idempotent")'),
      ('if (active !== null)', 'if (false && active !== null)')],
     operation_test, "unknown idempotent action absent is neither replayed",
     "UnknownMutationDispatchedOnce"),
    ("source-control-record-witness", operation,
     [('observed.write_id === control.write_id &&', 'true &&')],
     operation_test, "unknown control PATCH is dispatched once",
     "OriginalSettlementIsCausal"),
    ("source-control-retirement-witness", operation,
     [('observed.retired &&', 'true &&')],
     operation_test, "unknown control retirement is never replayed",
     "OriginalSettlementIsCausal"),
    ("source-control-intent-before-dispatch", operation,
     [('const next: LocalPending = { ...pending, control_write: control }\n            yield* store.writeJson(key, next)\n            pending = next',
       'const next: LocalPending = { ...pending, control_write: control }\n            pending = next')],
     operation_test, "unknown control PATCH is dispatched once",
     "OriginalIntentPrecedesDispatch"),
    ("source-unknown-successor-admission", operation,
     [('outstanding != null &&', 'false && outstanding != null &&')],
     operation_test, "a successor is refused while the original target request may still arrive",
     "SuccessorWaitsForSettlement"),
    ("source-parent-child-preflight", operation,
     [('if ("source_input" in selectedIntent) {', 'if (false && "source_input" in selectedIntent) {')],
     "packages/core/test/shared-current-source-write.test.ts",
     "a Source successor waits for the original unique child CREATE",
     "AllOriginalChildrenSettledBeforeSuccessor"),
    ("source-parent-every-child", operation,
     [('for (const skillId of selectedIntent.source_input.affected_skill_ids) {',
       'for (const skillId of selectedIntent.source_input.affected_skill_ids.slice(0, 1)) {')],
     "packages/core/test/shared-current-source-write.test.ts",
     "a Source successor inspects every original child after the first child has completed",
     "AllOriginalChildrenSettledBeforeSuccessor"),
    ("source-manager-read-plan-fence", "packages/core/src/shared-current-source-writer.ts",
     [('if (acquired.has(identity)) return yield* effect', 'if (true) return yield* effect')],
     "packages/core/test/shared-current-source-writer.test.ts",
     "apply and sync enter the same manager Store fence before reading or planning",
     "SingleSourceWriter"),
    ("source-manager-no-local-fallback", "packages/core/src/shared-current-source-writer.ts",
     [('if (bindingPresent && manager === null)', 'if (false && bindingPresent && manager === null)')],
     "packages/core/test/shared-current-source-writer.test.ts",
     "a configured client cannot bypass its manager",
     "SingleSourceWriter"),
    ("source-materialized-owner-scope", "packages/core/src/shared-current-source-write.ts",
     [('!(yield* checked(() => uninitializedSourceSkill(library, owner.page))) &&',
       'false && !(yield* checked(() => uninitializedSourceSkill(library, owner.page))) &&')],
     "packages/core/test/shared-source-materialization-management.test.ts",
     "additive writer refuses a scope that omits an already materialized owner",
     "ReadyRevisionCoherent"),
    ("source-lazy-sibling", "packages/core/src/shared-source-materialization-management.ts",
     [('for (const contribution of current.contributions) {\n        const existing =',
       'for (const contribution of current.contributions) {\n        readyIds.add(contribution.skill_id)\n        const existing =')],
     "packages/core/test/shared-source-materialization-management.test.ts",
     "additive scope retains unrequested legacy members without initializing them",
     "LegacySiblingUntouched"),
    ("source-materialization-preserve", "packages/core/src/shared-source-materialization-management.ts",
     [('const contributionList = [...current.contributions]', 'const contributionList = []')],
     "packages/core/test/shared-source-materialization-management.test.ts",
     "additive scope retains unrequested legacy members without initializing them",
     "PublishedContributionsRemain"),
]
auth = "packages/core/src/notion-mcp-auth.ts"
auth_test = "packages/core/test/notion-mcp-auth.node.test.ts"
credential_store = "packages/core/src/notion-mcp-credential-store.ts"
credential_store_test = "packages/core/test/notion-mcp-credential-store.node.test.ts"
# Recovery is defended at both public resolution and the locked refresh boundary.
# Removing all three checks is a deliberate compound mutation, not one missing if.
allow_abandoned_refresh = [
    ('if (grant.kind !== "ready" || grant.refresh.kind !== "idle")',
     'if (grant.kind !== "ready")'),
    ('if (state.oauth.kind !== "ready" || state.oauth.refresh.kind !== "idle") {',
     'if (state.oauth.kind !== "ready") {'),
    ('if (state.oauth.kind !== "ready" || state.oauth.refresh.kind !== "idle")\n'
     '    throw authorizationRequired("MCP_AUTH_REAUTH_REQUIRED", "The Notion MCP grant is unavailable.")\n'
     '  const forceRefresh',
     'if (state.oauth.kind !== "ready")\n'
     '    throw authorizationRequired("MCP_AUTH_REAUTH_REQUIRED", "The Notion MCP grant is unavailable.")\n'
     '  const forceRefresh'),
]
auth_cases = [
    ("mcp-callback-issuer", auth,
     [('url.searchParams.get("iss") !== issuer ||', 'false ||')],
     auth_test, "callback rejects issuer before exchanging", "CallbackMustValidate"),
    ("mcp-cancel-one-owner", auth,
     [('if (selected.waiters.size === 0) selected.controller.abort()', 'selected.controller.abort()')],
     auth_test, "one cancelled waiter leaves the shared authorization", "WaiterCancellationIsLocal"),
    ("mcp-retired-code-exchange", auth,
     [('// Code exchange is a side effect; stale callbacks are rejected before dispatch.\n    await fence()',
       '// Deliberate mutation: omit the outer pre-exchange fence.'),
      ('if (current.grantEpoch !== expectedEpoch)\n'
       '        throw fail("MCP_AUTH_STALE", "The connection changed before code exchange.")',
       'if (false && current.grantEpoch !== expectedEpoch)\n'
       '        throw fail("MCP_AUTH_STALE", "The connection changed before code exchange.")')],
     auth_test, "logout in another process fences a still-listening callback", "RetiredCallbackCannotExchange"),
    ("mcp-retired-grant-commit", auth,
     [('if (current.grantEpoch !== expectedEpoch)\n'
       '        throw fail("MCP_AUTH_STALE", "The connection changed before the OAuth grant was saved.")',
       'if (false && current.grantEpoch !== expectedEpoch)\n'
       '        throw fail("MCP_AUTH_STALE", "The connection changed before the OAuth grant was saved.")')],
     auth_test, "logout in another process during identity verification", "LogoutCannotResurrectGrant"),
    ("mcp-marker-before-dispatch", auth,
     [('await commit(marked)', 'void marked')],
     auth_test, "refresh saves a durable marker before dispatch", "NoAbandonedReplay"),
    ("mcp-refresh-exclusion", credential_store,
     [('withLocalLocks(\n          this.directory,\n          ["notion-mcp-credentials"],\n          Effect.tryPromise({',
       'Effect.tryPromise({'),
      ('          }),\n        ),\n      )', '          }),\n      )')],
     auth_test, "two actual processes serialize refresh", "ExclusiveRefresh"),
    ("mcp-crashed-refresh-replay", auth, allow_abandoned_refresh,
     auth_test, "a process killed after provider rotation", "NoAbandonedReplay"),
    ("mcp-timeout-refresh-replay", auth, allow_abandoned_refresh,
     auth_test, "a timed-out refresh leaves its marker", "NoAbandonedReplay"),
    ("mcp-expired-store-publication", credential_store,
     [('private async publish(state: McpStoredState): Promise<void> {\n'
       '    mcpGuard(this.options.signal, this.options.deadline)',
       'private async publish(state: McpStoredState): Promise<void> {'),
      ('mcpGuard(this.options.signal, this.options.deadline)\n'
       '    this.options.beforePublish?.()\n    await rename(staged, this.file)',
       'this.options.beforePublish?.()\n    await rename(staged, this.file)')],
     credential_store_test, "deadline reached inside a transaction", "CurrentGrantCommit"),
    ("mcp-expired-waiter-exchange", auth,
     [('if (!waiter.signal?.aborted && waiter.deadline > Date.now()) return true',
       'if (!waiter.signal?.aborted) return true')],
     auth_test, "an expired waiter cannot exchange a callback", "RetiredCallbackCannotExchange"),
    ("mcp-expired-waiter-commit", auth,
     [('if (!waiter.signal?.aborted && waiter.deadline > Date.now()) return true',
       'if (!waiter.signal?.aborted) return true')],
     auth_test, "an expired waiter cannot commit returned tokens", "ExpiredFlightCannotCommitGrant"),
    ("mcp-publication-owner", credential_store,
     [('this.options.beforePublish?.()', 'void 0')],
     credential_store_test, "a retired publication owner cannot replace durable state", "ExpiredFlightCannotCommitGrant"),
]
inventory_cases = {}
if args.suite in ("notion-mcp-search", "skill-reference"):
    inventory = repo / "verification/models" / args.suite / "mutations.json"
    shutil.copy2(inventory, out / "mutations.json")
    reviewed_cases = []
    for row in json.loads(inventory.read_text()):
        reviewed_cases.append((row["name"], row["file"], row["replacements"],
                               row["test"], row["pattern"], row["rule"]))
    assert reviewed_cases, "Missing reviewed domain guard mutations"
    inventory_cases[args.suite] = reviewed_cases
cases = {"request-engine": request_cases, "current-lifecycle": lifecycle_cases,
         "notion-mcp-auth": auth_cases, **inventory_cases}[args.suite]
if args.case:
    requested = set(args.case)
    assert requested <= {case[0] for case in cases}, "Unknown reviewed mutation case"
    cases = [case for case in cases if case[0] in requested]
originals = out / "originals"
originals.mkdir()
results = []
summary = {
    "complete": False, "passed": False, "suite": args.suite,
    "selected_cases": [case[0] for case in cases],
    "fixture": str(fixture), "source_commit": coverage.get("synchronized_commit", coverage.get("source_base")),
    **identity,
    "verifier_sha256": sha(Path(__file__).read_bytes()),
    "result_classifier_sha256": sha(classifier_path.read_bytes()),
    "source_identity_sha256": sha(identity_path.read_bytes()),
    "coverage_sha256": sha(coverage_path.read_bytes()),
    "runtime": {"bun": subprocess.check_output(["bun", "--version"], text=True).strip(),
                "node": subprocess.check_output(["node", "--version"], text=True).strip(),
                "python": sys.version.split()[0]},
    "source_hashes": coverage["files"],
    "dependency": ({"effect": "4.0.5", "file": cache, "sha256": coverage["files"][cache]}
                   if args.suite == "request-engine" else None),
    "scope": ("Controlled public Notion service/coalescer/scheduler and SDK code. The immutable runtime case uses an owned local HTTP server, independent public SDK runtimes and a frozen fixture; no real credentials or remote Notion mutations."
              if args.suite == "request-engine" else
              "Production current reader, finite operation kernel and Source sync coordinator with controlled Notion service responses. Each guard is removed in an isolated source copy and checked by its behavioral assertion. The pending-before-decision case deliberately removes both local-pipeline and remote-intent checks. The current-read-final-fence case removes both the root-page and original consumption comparisons; either rejects its existing writer trace. Library guards use independently fixed root/DB/DS facts and the original Store intent; the SQLite binding and coordinator/address cases exercise real owned local storage across independent process restart. The Source ref late-return case uses real Git, SQLite and separate OS processes against an owned local repository. No live Notion, Pi, real provider, cross-machine locking, power-loss, or read-after-check CAS claim."
              if args.suite == "current-lifecycle" else
              "Production MCP authorization and credential store with real loopback OAuth HTTP, fake credentials, independent Node processes and an owned SIGKILL crash. Every mutation must fail an existing behavior assertion, then restore and pass. The pre-exchange, abandoned-refresh and expired-publication cases remove multiple defensive checks. No real OAuth, remote Notion, browser, cross-machine or power-loss guarantee."
              if args.suite == "notion-mcp-auth" else
              "Production Hosted MCP content-search qualification and SDK source/auth fences with controlled transport and metadata fixtures. Each reviewed guard mutation must cause a behavior assertion failure and pass after exact restoration. No live Notion or Pi acceptance claim."
              if args.suite == "notion-mcp-search" else
              "Production Skill reference binding, selected manifest and frozen import relation guards. Each mutation runs in a private source copy and must fail its actual behavior assertion, then pass after exact restoration. No live Notion, historical-byte recovery, arbitrary author-intent or installed Broker claim."),
    "results": results,
}
def save():
    (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
def failure_hook(kind, error, traceback):
    summary["error"] = {"type": kind.__name__, "message": str(error)}
    save()
    sys.__excepthook__(kind, error, traceback)
sys.excepthook = failure_hook
def run(label, test, pattern):
    started = time.monotonic()
    node = test.endswith(".node.test.ts")
    report = out / (label + ".json")
    command = (["node", "node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.ts",
                test, "-t", pattern, "--reporter=json", "--outputFile=" + str(report)] if node else
               ["bun", "test", test, "-t", pattern, "--timeout", "10000"])
    try:
        p = subprocess.run(command, cwd=fixture, text=True, capture_output=True,
                           timeout=120 if node else 25)
    except subprocess.TimeoutExpired as error:
        content = (error.stdout or b"") + (error.stderr or b"")
        (out / (label + ".log")).write_bytes(content + b"\nHARNESS TIMEOUT\n")
        raise
    (out / (label + ".log")).write_text(p.stdout + p.stderr)
    if node:
        assert report.exists(), (label, "missing structured Vitest result", p.stdout, p.stderr)
        data = json.loads(report.read_text())
        assertions = [a for file in data["testResults"] for a in file["assertionResults"]]
        p.real_assertions = [a for a in assertions if a["status"] in ["passed", "failed"]]
        p.assertion_failures = [message for a in p.real_assertions if a["status"] == "failed"
                                for message in a.get("failureMessages", [])]
    return p, round(time.monotonic() - started, 3)
def passed_test(p):
    return (any(a["status"] == "passed" for a in p.real_assertions)
            if hasattr(p, "real_assertions") else "(pass)" in p.stdout + p.stderr)
# Files/Skills/Records/Sources parent ownership is independently enforced by
# inspectTable and the final relation readback. Removing only one is safely
# rejected by the other; this one invariant-level mutant removes both checks.
additional_mutation_files = {
    "source-materialization-preserve": [
        ("packages/core/src/shared-current-source-write.ts",
         [('current.declaration.contributions.some(',
           'false && current.declaration.contributions.some(')]),
    ],
    "library-physical-data-source-parent": [
        ("packages/core/src/shared-sources-library.ts",
         [("property(row.parent).database_id !== table.database_id", "false")]),
    ],
}
save()
for name, filename, replacements, test, pattern, rule in cases:
    mutations = []
    for index, (member, changes) in enumerate(
            [(filename, replacements), *additional_mutation_files.get(name, [])]):
        target = fixture / member
        original = target.read_bytes()
        stem = name if index == 0 else name + "." + str(index) + "." + target.name
        (originals / (stem + ".original")).write_bytes(original)
        text = original.decode()
        for old, new in changes:
            assert text.count(old) == 1, (name, member, "guard drift", old, text.count(old))
            text = text.replace(old, new, 1)
        mutated = text.encode()
        (originals / (stem + ".mutant")).write_bytes(mutated)
        mutations.append((member, target, original, mutated))
    assert len({target for _, target, _, _ in mutations}) == len(mutations), name
    baseline, baseline_seconds = run(name + "-baseline", test, pattern)
    assert baseline.returncode == 0, (name, "baseline failed", baseline.stderr)
    assert passed_test(baseline), (name, "no baseline test ran")
    lifecycle_failures = None
    try:
        for _, target, _, mutated in mutations:
            target.write_bytes(mutated)
        broken, broken_seconds = run(name + "-mutant", test, pattern)
        output = broken.stdout + broken.stderr
        assert broken.returncode != 0, (name, "real mutation escaped")
        assert failed_assertion(broken), (name, "not an assertion failure", output)
        if name == "immutable-runtime-scope":
            lifecycle_failures = immutable_runtime_scope_failures(broken)
            assert lifecycle_failures is not None, (
                name, "both survivors must encounter the creator's closed scheduler or SQLite connection", output)
    finally:
        unchanged = all(target.read_bytes() == mutated for _, target, _, mutated in mutations)
        for _, target, original, _ in mutations:
            target.write_bytes(original)
        assert unchanged, (name, "concurrent fixture modification")
    restored, restored_seconds = run(name + "-restored", test, pattern)
    assert restored.returncode == 0, (name, "restored failed", restored.stderr)
    assert passed_test(restored), (name, "no restored test ran")
    assert all(target.read_bytes() == original for _, target, original, _ in mutations)
    _, _, original, mutated = mutations[0]
    row = {
        "case": name, "rule": rule, "file": filename,
        "test": test, "test_pattern": pattern,
        "original_sha256": sha(original), "mutant_sha256": sha(mutated),
        "mutated_files": [{"file": member, "original_sha256": sha(before),
                           "mutant_sha256": sha(after)} for member, _, before, after in mutations],
        "baseline_exit": baseline.returncode, "mutant_exit": broken.returncode,
        "restored_exit": restored.returncode,
        "seconds": [baseline_seconds, broken_seconds, restored_seconds],
    }
    if lifecycle_failures is not None:
        row["lifecycle_failures"] = lifecycle_failures
    results.append(row)
    save()
    print(json.dumps({"case": name, "rule": rule, "caught": True}), flush=True)

for name, expected in coverage["files"].items():
    assert sha((repo / name).read_bytes()) == expected, f"Protected checkout changed: {name}"
summary["complete"] = True
summary["passed"] = True
summary["real_guard_mutations_caught"] = len(results)
summary["protected_checkout_unchanged"] = True
save()
print(json.dumps({"passed": True, "real_guard_mutations_caught": len(results), "out": str(out)}))
