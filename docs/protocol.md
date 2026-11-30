# CLI and SDK reference

This reference describes the current `next` CLI and SDK 4.
The [current library contract](current-contract.md) defines table ownership, current descriptors,
operation states, and the remaining cutover work.
Use [the usage guide](usage.md) for commands and [the authoring guide](shared-authoring.md) for complete imports.

## Commands and output

The package and executable are `ntn-skills`.
Normal CLI results contain one JSON value on stdout.
Success includes `ok: true`. Typed failures include `ok: false`, `error.code`, and `error.message`.
A failure may also include `error.details`, request metrics, and a suggested `next.argv`.

Help and version return text. `read --raw` returns successful UTF-8 content as text.
`use` has its own instruction-text output; use `--json` for its structured result.
The `skills` actions return text by default and accept `--json` for structured
results. Their typed failures follow the same JSON error contract.
Stderr can contain runtime warnings. It is not a second stable result channel.

Exit status is 0 for success, 1 for an operation failure, 2 for invalid arguments, and 130 for interruption.
A suggested next command does not authorize another mutation.

The installed parser is the command reference:

```bash
ntn-skills schema
ntn-skills schema skills get
ntn-skills schema ctl library import
ntn-skills schema ctl library members-plan
ntn-skills schema ctl library projection
ntn-skills schema ctl library profile set
```

`schema` and `--help` work offline.
Schema output includes parameter types, occurrence bounds, defaults, and constraints.
The root schema is shallow; query an exact command path for its full definition.

| Command | Current responsibility |
| --- | --- |
| `list` | Paginated discovery metadata with explicit coverage |
| `list --search-in content` | Bounded remote Notion search with fresh REST admission and non-exhaustive coverage |
| `auth mcp login/status/logout/set-token/clear-token` | Independent MCP token selection and OAuth connection |
| `read` | One selected file or text range |
| `use` | Instructions and Requires expansion |
| `files` | Complete selected file directory and returned refs |
| `export` | Complete selected bytes in a local ZIP or directory |
| `service configure/start/install/stop/status/sync/results/run` | Configure and supervise the one remote consumption owner; inspect bounded results and actual total work |
| `skills` / `skills list` | Offline catalog of the product Skills shipped with this package |
| `skills get NAME` | Exact bundled Markdown; `--full` includes supporting files and `--path` selects one file |
| `skills path [NAME]` | Actual bundled catalog or Skill directory |
| `ctl library init/inspect/files` | Current descriptor, initialization, or selected-owner directory |
| `ctl library import` | Complete current Skill replacement, dry run, or same-operation resume |
| `ctl library import-batch` | Explicit local root/file mapping, frozen batch import and relation application |
| `ctl library members-plan` | Conservative relationship discovery and an optional portable copy with confirmed links |
| `ctl library source apply/refresh` | Explicit Git contribution changes and same-parent finite recovery |
| `ctl library projection` | Complete Notion text for one current Skill or the daily set, with read-only preview and single-Skill resume |
| `ctl library profile` | Current shared Profile rules and machine selection |
| `ctl config/cache/doctor` | Local configuration, cache, or scoped diagnostics |
| `ctl views/prepare/resolve` | View discovery, graph preparation, or relative-reference resolution |
| `ctl api` | A scoped read-only Notion API request |

The `skills` family reads the executable's package without Notion credentials,
Library resolution, configuration, cache or state writes. Names come from
`skills list`, and `--json` is available for each action. A single-file `get`
emits its original Markdown by default; multiple selections and `--full`
include file labels. `get --all` selects every bundled Skill. `--full` and
`--path` are mutually exclusive. Package upgrades replace the bundled guides
together with the CLI; there is no independent Skill installation or registry.

## Identity and selected reads

The [remote search contract](notion-mcp.md) defines `contentSearch`, its SDK
capability version, credential priority, result fields and publication fences.

The complete identity is `{ libraryId, skillId }`. Its public record ID is a
canonical current root URI, such as `skill://architect?library=44444444-4444-4444-8444-444444444444`.
`skill://architect` is contextual: a containing document supplies its Library;
at a tool entry, explicit `--library` or `default_library` binds it once.
No containing context means no resolution. Names and aliases are discovery labels.
The Library ID is the canonical UUID of its dedicated Notion root page. The
four-table descriptor binds that root to its exact databases and data sources;
a Skills database ID is not a Library selector.
A physical page UUID or Notion URL remains a separate adapter input; a UUID in a
`skill://` authority is still a stable Skill ID.

Tools emit full owner refs with a `snapshot` parameter for fixed content.
The selected manifest maps an exact path to its native File binding or frozen
Source route and byte identity. Source files need not have a Notion Files row.
There is no public `file_id` query parameter or File-ID repair for an old path.
Preserve returned refs rather than constructing them from a title.
`read RELATIVE --from CONTAINING_REF` resolves from the actual containing file.
Within one Skill it retains that selection. Crossing a Skill root requires the
containing file's selected Source route and a unique contribution mapping; otherwise
use an explicit stable reference. Nested files use their own path and Source route.
Cache directory adjacency and display names do not establish cross-Skill identity.

For current owner-local paths, `ctl resolve` can perform a syntactic calculation
after binding the Library. Fixed resolution validates the actual containing path
in the selected manifest. A pathless fixed ref selects that manifest's entrypoint;
current metadata never changes it. A same-owner current link from a fixed document
retains its pin; a cross-owner link selects the target's own current or fixed tree.
The SDK `resolveReference` requires a full fixed containing-file ref.
The [reference contract](skill-reference-redesign.md) defines the grammar and cutover.

A local snapshot fixes the manifest for one selection.
Its opaque ID includes the observed record metadata. A metadata-only refresh can
change that ID while preserving content version and file hashes. Earlier complete
session bindings keep their own exact local manifest; current metadata does not replace them.
A complete manifest does not imply that every file's bytes are cached.
Missing bytes can be fetched only through that selection's unchanged current acquisition route.
An unavailable selection returns an explicit failure and requires current reselection.
It does not trigger remote history recovery.

Current targets accept one of `--refresh`, `--offline`, or `--max-age`.
Fixed refs and snapshot IDs reject refresh and max-age.
Offline content is evidence of a local selection, not proof of current remote access.
Ordinary reads check Enabled and reject an observed unfinished current operation.

## Current management commands

`ctl library skill create INPUT --library LIBRARY_ID --skill-id ID` selects native
Markdown and exact resources for other files. `skill update TARGET` changes only
explicit content, metadata or relations; unmentioned files stay current.
`skill register PAGE_ID` preserves an authored page in the exact Skills table and
fills missing registration. `skill remove TARGET` owns supporting/resource
retirement and incoming same-library Members/Requires cleanup. Every action uses
exact identities, dry-run and shared request budgets. See [daily authoring](shared-authoring.md#manage-native-skills).

`ctl library import INPUT --library LIBRARY_ID --skill-id ID` admits the complete local input before Notion access.
The accepted input is a directory, ZIP, or explicitly selected Markdown file.
The input limit is 128 MiB expanded and 10,000 entries. The ZIP wire limit is 138 MiB.

The default representation is exact Notion resource content. Generated reading projections are separate and do not block readiness.
An existing Notion-owned supporting file omitted from the input is removed.
Repeat `--native PATH` for editable supported Markdown with exact frontmatter and
mode. All native writers accept normal LF/CRLF and terminal newlines, verify full
Notion readback for structural equivalence and report formatting normalization.
Original input fingerprints remain fixed; native read/export uses the current
Notion body. Lost content or changed meaning cannot complete an intent.
For Markdown paths, an automatic link added to original plain text can be
corrected through its precisely bound rich-text block in the same operation.
This is a management write followed by strict complete readback; reads do not
modify content, and existing links, code, styles and other differences are not ignored.
An exactly matched valid Skill hyperlink dropped by Markdown transport can also
be restored. Native rich text uses a reversible `entrypoint.md/..` path pair;
complete comparison checks the same Skill, Library scope, path and selection.
An empty path still selects the declared entrypoint. This is confined to native
hyperlink representation: original Markdown requests, frozen input fingerprints,
image sources and literal text remain unchanged. See [the native contract](current-contract.md#native-skill-hyperlinks)
for readback and recovery requirements.
Unknown or noncanonical native paths are rejected locally; the selection is part
of the input fingerprint and must match on resume. A target containing any Source
main or supporting file returns `CURRENT_SOURCE_MANAGEMENT_REQUIRED` in both dry-run
and apply, even when the exported bytes are unchanged. Source removal, takeover,
renaming and rebinding need coordinated contribution management; use Source
apply/refresh for its supported mapping and exclusion changes. Takeover and
Source removal remain separate work. Reading or exporting the target remains available.
Portable version 2 supports the canonical main path for its content kind.
Portable relations carry same-library current root refs such as
`skill://architect?library=44444444-4444-4444-8444-444444444444`. They have no path or snapshot. Omitted Members
or Requires preserves an existing field, `[]` clears it, and an array replaces the full set.
Prompt inputs reject relations. Both fields require registered single-property
relations to the same Skills data source. Names, page URLs, foreign libraries,
duplicate/self targets, projection metadata and unknown fields fail admission.
Changed sets are limited to 100 targets; larger unchanged sets are retained after
complete pagination. Changed Requires checks its reachable dependency closure for
cycles and rechecks the observed closure before ready. Export includes both sets.

For a first import only, omitted Members can be discovered from confirmed exact
canonical Skill links in active Markdown. An explicit Members set takes precedence, including
`[]`; existing relationships are never replaced by a new scan. Requires is never
inferred. Inline, fenced and indented code, comments and images are excluded. A naked mention,
template placeholder or similar filename is insufficient evidence. Actual active
prose links remain candidates even in prose describing an example. Import and
dry-run expose this decision through `members_discovery`.

`ctl library members-plan INPUT --library LIBRARY_ID --skill-id ID [--bindings FILE]
[--output DIR_OR_ZIP]` reports `member_policy`, `confirmed`, `unresolved`, `importable`
and optional `relations` without Notion mutation. Omitted relations preserve existing
sets; they are not returned as empty arrays. Each unresolved item has `blocks_import`.
Bindings declare an original root plus exact repository
paths and same-library stable refs. When the plan is importable, optional output
creates a portable copy and rewrites only confirmed local links to canonical refs.
Original input is unchanged. See [binding format and examples](shared-authoring.md#discover-members-before-a-local-import).

`ctl library import-batch MANIFEST --library LIBRARY_ID` freezes an explicitly selected
set of local roots, their admitted files, body replacements and final relations
before writing. It creates/updates bodies first and applies relations second;
Members cycles are supported, Requires cycles are rejected. This is not an atomic
multi-Skill publication: a partial batch can expose ready bodies before the final
relation phase completes. Use its complete result as the batch completion boundary.
`--rebind-from LIBRARY_ID` permits exact old-to-new owner mappings only for
batch-owned current refs and relations. Fixed body refs and unrelated external
refs retain their original owner. No automatic same-name match is permitted.
Resume keeps the same manifest, input bytes, options and operation ID; it uses the
persisted plan instead of rescanning or reinterpreting omitted relations.
Unknown creation outcomes remain blocked until verified. See [batch import](shared-authoring.md#import-an-explicit-local-batch).

`--dry-run` reads current metadata without remote mutation or operation allocation.
It reports the input hash, desired files, removals, and the body checks still required during apply.
`--operation ID --resume` continues the same complete input and original operation.
Apply returns success only with a ready current tree. Its current result includes
`library.library_id`, `library.database_id`, `library.data_source_id`, operation,
Skill/page identities, input hash, files and relation summary. Brokers use this
binding to invalidate only the corresponding directory after mutation.
These commands do not create content versions.

`ctl library source apply INPUT --library LIBRARY_ID` accepts one complete bounded JSON
`{version:1,definition,contributions}`. `source refresh SOURCE_ID --library LIBRARY_ID`
reads that declaration from the current Source and uses the same coordinator.
Regular Git files from GitHub or credential-free HTTP(S) Git origins support manual/pinned policy and local machine authentication. All selected discovered members are included; contributions preserve stable identity overrides. New identities are deterministic. Upstream member deletion, including an empty selection, retires pure Source Skills and Files. Provider failures do not authorize deletion. Contribution mapping/exclude uses exact member-relative file paths; Selection filtering chooses members.

Source dry-run reads the provider and affected current directories, with zero
semantic writes. Source success returns the same `library` triple, `state: ready`,
Source/page identities, affected Skill IDs and child results. Retired children have `state: removed`, `status: removed` and `files: 0`; completed current children remain `state: ready`. Rebuilt physical page IDs can change while stable Skill IDs remain. These results invalidate matching Broker discovery, without adopting content from the write result. Resume uses the
original operation, complete declaration and frozen commit; a changed visible
Notion declaration cannot replace that original input. Parent progress is a
finite target cursor, removed with the operation on completion. Desired paths explicitly replace native/resource authority; excluded native bodies and unrelated contributors are preserved. Generated projections do not gate completion. Both paths share the same
HTTP budget; Git subprocess HTTP/wire bytes are unmetered, while deadline and
file limits still apply. See [authoring](shared-authoring.md#apply-or-refresh-a-git-source).

`ctl library projection PAGE_ID --library LIBRARY_ID` reads the current complete tree and
verified originals, renders source/resource text with the existing renderer, and
checks the actual Skills/Files bodies. Native bodies are verified without writing;
non-text files are explicitly skipped. `--dry-run` inspects without writes. Equal
complete bodies are a zero-write no-op. Projection keeps the real Skill ready, so
an unfinished generated-body intent does not block ordinary consumption.

`projection --daily --library LIBRARY_ID` selects Source 日用 current members ∪ Skill 日用
∪ Default Context. Complete checkbox-schema and pagination checks precede target
writes. Existing Enabled and 期望删除 are reported and preserved. The batch stops
on the first failure and reports completed/remaining targets plus the exact
single-Skill operation. Resume it with `projection PAGE_ID --library LIBRARY_ID
--operation ID --resume`, then rerun daily. Daily rejects `--operation` and
`--resume`; projection exposes no supersede. One invocation budget covers the
whole batch. See [text generation](shared-authoring.md#generate-readable-text-in-notion).

Profiles have one current Record and a conflict-detection fingerprint.
`profile set` replaces the full rule set and requires `--name`, `--enabled`, and `--expect`.
Omitted optional rules are removed.
`--reconcile` observes an unresolved Profile intent without repeating its mutation.
Profiles and Views do not bypass access or Enabled checks.

## SDK 4

The package exports `ntn-skills/sdk` and generated TypeScript declarations.
`SDK_VERSION` is 4; consumer and resource-read contracts are both 2. Reference,
read-output proof, effects and candidate snapshot versions remain independent.
There is one accepted version of each contract and one real-file content Store.

| Export | Result or behavior |
| --- | --- |
| `selectLibrary` | Select a canonical Library root from explicit input or local configuration, without HTTP |
| `readLocalView` | Read V: the current complete local Default entries, original manifest metadata, Requires bindings, pending and failed targets, revision and owned projection root |
| `readInstalled` | Inspect an exact installed artifact, its real paths and verified file readiness |
| `consumeInstalled` | Prepare selected installed root/Requires artifacts entirely offline; preserve supplied accepted session bindings |
| `reserveLocalSelection` | Under the shared acceptance/GC barrier, reserve exact artifacts or the current V and return a deadline |
| `commitLocalSelection` | Atomically turn an unexpired candidate into accepted instance pins |
| `releaseLocalSelection` | Cancel a candidate, or close the instance while preserving its bounded recovery window |
| `readCandidateSnapshot` | Read existing explicit-discovery facts, original observation times and denials; never a Default admission source or remote fallback |
| `serviceStatus`, `serviceSync` | Inspect the independent service or explicitly request observation and complete Default installation; report S projection conflicts/failures separately from valid V |
| `resolveLibrary` | Request actual root/table verification through the service |
| `listCatalog`, `listSkills` | Explicit remote discovery, with existing coverage and bounded pagination; an explicit offline option reads only existing facts |
| `readSkill`, `listSkill` | Fixed installed selections read locally without RPC; current selections and declared missing-byte acquisition use the service |
| `resolveReference` | Resolve from its exact fixed containing File locally; only an explicit current cross-member Source relation can request the service |
| `consume` | Contract 2 complete instruction graph, real local root paths and immutable Requires bindings |
| `readResources` | Contract 2 bounded read of exact selected resources; installed bytes stay local, declared missing bytes use the service |
| `decodeConsumeResult`, `decodeResourceReadResult` | Validate the corresponding proof without network work |
| `compareNativeMarkdown` | Pure complete Native Markdown comparison used by the existing management writer |

Fixed CLI export also reads installed files locally without `--offline`. Relative
reads retain the containing selection for the same owner. A cross-member Source
relation may request its current contribution map; this does not turn a denial,
corrupt artifact or missing manifest into a new selection. Explicit offline mode
forbids acquisition and current relationship lookup.

Remote operations submit versioned requests to the user service's private local
socket. Importing the SDK starts no process, timer, observer or HTTP transport.
The service owns its startup environment, credentials, cwd and remote work.
`options.env` selects client roots and credential identity; it cannot replace the
running daemon's Git executable or environment. A credential/origin mismatch
returns `SERVICE_SCOPE_MISMATCH`. Apply changed service environment through an
explicit service installation/restart. Each client can cancel its wait without
cancelling work shared with another consumer. A missing service returns
`SERVICE_UNAVAILABLE`; it never causes direct remote work in the SDK or Pi.

Pure local calls use the established credential-to-scope binding. Installed
consumption uses a closed HTTP transport and works with the service stopped.
Unknown scope, missing selected bytes and observed denials remain explicit
errors. No local miss silently upgrades the selection or starts a remote request.
The old combined `listCatalog({directory})` and `onCatalogSettled` callback are
removed. V owns Default admission; explicit discovery has one ordinary result.

A prepared result separates complete manifest metadata from materialized files.
Every local artifact identifies `artifact_id`, `directory` and `entry_path` in
`packages/ARTIFACT_ID/tree`. Non-Default preparation may materialize only the
entry; supporting resources are acquired explicitly. Default publication requires
every declared file and the full Requires closure to be verified before V/S.

Hosts provide `options.consumer: {instance_id, pid}` when acceptance follows a
menu or input decision. A successful result may include
`local_reservation: {instance_id, reservation_id, expires_at}`. Commit it only
after the request is accepted; release it on cancellation, handled input or late
completion. A reservation expires after ten minutes by default. Expired commit
clears it and returns `RESERVATION_EXPIRED`, requiring a new selection. Ordinary
SDK calls without a deferred consumer commit after validating the successful
result. Accepted pins have no activity TTL. See [local references](local-distribution.md#references-and-retirement).

Consumption effects contain exactly `version: 1`, `remote_writes`, and
`author_content`. `remote_writes: "none"` requires `author_content: "unchanged"`.
Unknown or incomplete effects remain unknown. Preparation, a local path and a
candidate reservation do not prove model delivery, activation or turn completion.
The host retains its actual provider/turn/projection guards.

```ts
import { consume, readLocalView, SDK_VERSION } from "ntn-skills/sdk"

const localDefaults = await readLocalView({ library: "LIBRARY_ROOT_UUID" })
const result = await consume(
  { version: 2, targets: ["EXACT_REF_FROM_EXPLICIT_DISCOVERY"], purpose: "use" },
  { library: "LIBRARY_ROOT_UUID" },
)
```

`consume` and `readResources` return `ready`, `failed`, or `cancelled` results.
Nonempty `requestedFiles` in `consume` remains reserved and rejected; use
`readResources` for an exact supporting-file set. Generated declarations own
the complete input and output shapes.

## Requests and limits

Limits apply to different boundaries. A small output page does not imply a fixed HTTP cost.

| Boundary | Current limit or behavior |
| --- | --- |
| `list --limit` | 1–500 returned metadata records, default 50 |
| Current file index | Complete pagination for the selected owner before claiming a complete directory |
| Graph preparation | Defaults of 64 nodes, depth 16, 1 MiB instructions, and 256 KiB context |
| `readResources` | Defaults of 16 files, 1 MiB, and 30 seconds; maxima of 64 files, 16 MiB, and 120 seconds |
| Notion service | Four concurrent attempts by default; `NTN_SKILLS_NOTION_CONCURRENCY` accepts 1–64 |
| Local request schedule | Default 350 ms admission spacing, shared by participating CLI processes on one machine |
| Admission | One five-minute deadline across a request's retries; bounded queue of 256 |
| HTTP attempt | `NTN_SKILLS_REQUEST_TIMEOUT_MS`, default 30 seconds, for each attempt |
| Current import, Source management and projection | `--max-requests` default 1000 attempts; `--max-bytes` default 536870912 payload bytes; `--timeout` default 600000 ms for the complete invocation |

Graph budgets count nodes and bytes; they are not HTTP request-count limits.
Current import includes library lookup, relation closure, retries, uploads,
provider downloads, native body writes, pagination, cleanup and readback in one
invocation budget. Projection similarly includes daily selection, all selected
Skills, original acquisition, generated bodies and readback. The three flags
require positive safe integers. Nested calls
reuse the same budget. Success and operational errors report the budget snapshot.

Known request bytes must fit before dispatch. An admitted response is accounted
at its response boundary and can exceed the byte limit; no subsequent request
is admitted after exhaustion. Limits exclude HTTP/TLS framing. A timeout or
exhausted budget preserves uncertain effects and the unfinished operation. A new
explicit resume gets a fresh invocation budget without creating content history.
A per-attempt timeout alone does not bound an unrelated command or full census.

Eligible identical in-flight reads share one request execution.
Completed responses use the separate cache policy.
Mutations and file-bearing requests do not coalesce.
Other machines and clients outside this engine do not share the local scheduler.
Admission spacing does not guarantee exact server arrival spacing.

Eligible transient reads retry at most three times after the initial attempt.
A mutation retry requires a structured rejection proving that the attempt had no effect.
An uncertain write is left for its original operation to reconcile.

Set `NTN_SKILLS_REQUEST_TRACE_LIMIT` to retain a bounded safe HTTP trace.
Where supported, `--metrics` adds measured request information to structured output.
Metrics distinguish callers, coalescing, queue waits, retries, and actual network attempts.
Missing or truncated trace data does not prove that no request occurred.
A complete zero-request observation requires enabled tracing, zero total requests, an empty trace,
zero dropped events, and no in-flight requests.

Content cache age defaults to 3,600,000 ms and catalog age to 60,000 ms.
Explicit read age wins over a stable Skill's Profile override, then its Profile default, then the product default.
Long age delays change visibility. Full-body and current-eligibility checks retain independent deadlines.
A cache hit does not improve discovery coverage.

## Environment and local storage

The runtime requires Node.js 22.23.5+ within 22.x, 24.22.3+ within 24.x, or 26.13.1+ within 26.x.
Bun builds the repository and runs applicable tests; it is not the product runtime.

Authentication selects nonempty `config.token` before nonempty `NOTION_API_TOKEN`.
`ctl config set-token --stdin` stores a private local plaintext value.
`ctl config clear-token` removes that override.
Configuration output omits the token.

| Data | Explicit application directory | XDG fallback | Home fallback |
| --- | --- | --- | --- |
| Configuration | `NTN_SKILLS_CONFIG_HOME` | `XDG_CONFIG_HOME/ntn-skills` | `~/.config/ntn-skills` |
| Local state | `NTN_SKILLS_HOME` | `XDG_STATE_HOME/ntn-skills` | `~/.local/state/ntn-skills` |
| Cache | `NTN_SKILLS_CACHE_HOME` | `XDG_CACHE_HOME/ntn-skills` | `~/.cache/ntn-skills` |

An explicit root names the application directory itself.
Pending current operations belong to local state and are not cache entries.
`ctl cache clear` retires disposable observations without resolving an operation or changing Notion.
It preserves credential-to-scope authorization bindings and known denials, and does not
delete installed artifact manifests or file trees. Its `entries` and `retired` receipts exclude
the preserved identity bindings. Current eligibility and body freshness still retire.
Fixed reads, directory inspection and exports require a locally known binding for the
selected credential and API origin that matches the snapshot's scope. An unknown
binding fails with `CACHE_SCOPE_UNAVAILABLE`; a different bound scope fails with
`SNAPSHOT_SCOPE_MISMATCH`. The same credential can read complete fixed bytes offline
after clearing observations, subject to known denials. This check makes no remote
authorization request; a missing binding requires explicit current validation first.
`distribution.sqlite` holds accepted targets, serving references, link ownership
and consumer/producer references. `packages/ARTIFACT_ID/manifest.json` and `tree/`
are the sole consumer content representation. `roots/default/BINDING/` contains
owned native-host symlinks. Bounded acquisition staging belongs to the cache
root and is not another consumer reader. `service/` holds the lifetime lock and
bounded durable operation results. `consumer-service.json` is user configuration.

`ctl cache gc` and background collection use the same reference barrier. They
protect V, actual S, producer/candidate/client references and unfinished management
operations. No online GC mode or Broker-private copy Store remains. Uninstalling
the package does not remove these directories; stop its user service first.

## Failure boundaries

| Failure | Required response |
| --- | --- |
| `AUTH_REQUIRED`, `ACCESS_DENIED` | Check the selected credential and exact library access |
| `CURRENT_SCHEMA_REQUIRED` | Complete the explicit current-content cutover |
| `STATE_CUTOVER_REQUIRED` | Use a fresh `NTN_SKILLS_HOME` for the current SQLite schema; use a fresh `NTN_SKILLS_CONFIG_HOME` if the configuration still contains retired bindings. Preserve the old roots for explicit content migration. |
| `CURRENT_OPERATION_PENDING`, `CURRENT_SKILL_NOT_READY`, `CURRENT_SOURCE_NOT_READY` | Inspect the original current operation; resume only its same input |
| `CURRENT_IMPORT_UNSUPPORTED`, `CURRENT_IMPORT_ENTRYPOINT` | Correct the local input contract before retrying |
| `CURRENT_SOURCE_MANAGEMENT_REQUIRED` | Preserve the existing Source File ID, logical path and Source binding. Contribution/exclusion management is required before removing, taking over, renaming or rebinding it; omitting the file or assigning a new ID cannot bypass this boundary. |
| `INPUT_CHANGED`, `INVALID_ARCHIVE`, `ARCHIVE_TOO_LARGE` | Fix the admitted local tree, archive, or size |
| `SHARED_ACQUISITION_CHANGED`, `SNAPSHOT_MISSING` | Reselect current content when the exact selection is unavailable |
| `WRITE_OUTCOME_UNKNOWN` | Retain the operation and reconcile its uncertain effect |
| `REQUEST_BUDGET_EXHAUSTED` | Inspect the reported budget; resume an unfinished operation explicitly with the same input |
| `RATE_LIMITED`, `NOTION_QUEUE_FULL`, `NOTION_SCHEDULER_UNAVAILABLE` | Inspect the request or scheduler failure without changing content authority |
| `STATE_RUNTIME_UNSUPPORTED` | Run the supported Node runtime before opening local state |

Source takeover/restore-follow and disable/removal are current explicit commands.
Pro-wide census, non-daily conversion and governance across related objects have
separate delivery boundaries.
The selected-owner index does not certify global orphan cleanup.
Local CLI and SDK checks do not certify the live Notion tables or Pi delivery.
