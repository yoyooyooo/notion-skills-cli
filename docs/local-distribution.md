# Local distribution and consumption

Notion owns current management
identity, Enabled, Default Context, source ownership and authored content. The
CLI core owns one real-file content store. One supervised user service owns
remote observation, preparation and default projection. SDK clients and Pi
never become fallback remote writers when that service is unavailable.

## Shared implementation boundaries

The existing current-management SQLite state and unfinished operations remain
intact. Consumer content is stored only in `packages/ARTIFACT_ID/tree`, with a
complete immutable manifest. Acquisition staging is bounded and never a second
consumer reader. No objects-to-Broker copy, metadata-only SKILL stub, private
host snapshot, or retained-root generation remains in the production path.

The existing fixed selection identity becomes the artifact identity. A new
consumer contract returns the verified `artifact_id`, `directory` and
`entry_path` with each entry. Callers use these real paths directly. Requires
bindings remain the complete fixed read set, not an implicit latest lookup.

D and serving references are committed in one atomic metadata index. V is
derived from that index and installed manifests in one local consistency
boundary; there is no separately authoritative V file. S is a rebuildable,
owned symlink projection. Default off removes V in the D transaction. A late
preparation must recheck the target generation, scope and eligibility before
publishing. Ordinary upgrades can keep an allowed complete old artifact; its
own metadata is what V advertises. Partial observations cannot erase targets.

`entry_ready` means complete manifest and entry bytes. It supports non-Default
consumption and atomic acquisition of missing declared resources.
`local_files_ready` means every declared file of the artifact is verified,
including paths, modes, lengths and hashes. Default admission additionally
verifies the complete Requires installation and each captured target generation.
Only that complete graph enters V/S. Already verified bytes are never overwritten.

Upstream main `SKILL.md` frontmatter may veto Default through the exact boolean
`disable-model-invocation: true`. Import and Source management persist this veto
in Notion's existing Default Context field. False or absent preserves the selected
management value; it never re-enables a previously disabled Default. Unknown
input preserves the field and leaves management incomplete. Supporting-file
frontmatter cannot veto the root. Same-commit Source sync still checks the exact
selected main; pinned/fixed Sources do not advance their revision for this check.

## SDK and service

The public SDK requires version 4, consumer contract 2 and resource-read contract
2. It provides `readLocalView`, `readInstalled`, `consumeInstalled` and local
instance references. These functions require no network or service.
Ordinary fixed `readSkill`, `listSkill`, `readResources`, same-owner
`resolveReference` and fixed CLI export use the installed package directly,
without a service RPC or an `offline` flag.
Only declared missing file bytes request acquisition. A cross-member relative
Source reference can explicitly request its current contribution map; local
same-owner resolution keeps the selected artifact. Known denial, corruption and
missing selection identity retain their errors. Explicit offline mode never
requests either operation.
Remote operations are service requests. Cancelling a shared preparation wait
does not cancel work accepted by the service.
The service uses the core's existing acquisition, authorization and metrics
logic. Its private direct-operation module is not a public client export.
Management uses the existing Source manager and Dagu contract; the consumer
service has no implicit remote mutation authority.

Service configuration lives under the normal CLI config root, independently of
the first Pi process. One user service has an OS-enforced lifetime lock; scope
jobs coalesce and installation concurrency is bounded. A process crash releases
the lifetime lock. Start, stop, status, sync, operation results and user-service
installation are public CLI operations. macOS launchd and Linux systemd user
supervision refer to the stable installed CLI, never a task checkout.

```sh
ntn-skills service configure LIBRARY_ROOT_UUID [ANOTHER_LIBRARY_ROOT_UUID]
ntn-skills service start
ntn-skills service sync --library LIBRARY_ROOT_UUID
ntn-skills service status
ntn-skills service results
ntn-skills service stop
```

`configure` replaces the complete user Library list. The default interval is
300000 ms and preparation concurrency is two; explicit flags can change them.
Metadata observation proceeds independently of the bounded content queue so a
slow download cannot delay an accepted Default-off revocation. Repeating an
unchanged complete target reuses its installed graph, while the original native
body proof deadline still requires later revalidation. A periodic observer never
turns an unknown remote result into a complete empty target set.

`start`/`install` writes the user launchd or systemd definition for the retained
package. Repeating an unchanged active definition keeps the process. `run` is
the foreground entry used by that supervisor and isolated tests. A process-held
SQLite lock excludes another service for the same roots. The private Unix socket
binds exact roots, protocol version and credential/origin fingerprint. Changing
a client cwd, Git PATH or token cannot reconfigure the running service; a real
credential mismatch is explicit. There is no detached fallback owner.
Consumer and management requests share the existing user request scheduler.
The supervisor preserves an explicit `NTN_SKILLS_SCHEDULER_ROOT`; otherwise it
leaves the variable unset so core selects the OS user account's
`.local/state/ntn-skills/request-engine`. Content Store roots and an overridden
`HOME` do not choose a separate quota queue.

The sole service wire format is version 2 at `/v2/consumer`. Its NDJSON frames
bind the request ID, method, roots and protocol version. Foreground content
search can receive authorization-open and authorization-close events before its
one terminal result or error. The SDK presents the UI; the service retains the
OAuth listener, credential commit and search. Closing that UI or disconnecting
that search retires only its authorization waiter. Other search waiters and
Default preparation continue under their existing owners. Old single-JSON
responses are rejected. Search and resource-read deadlines preserve the original
absolute time bound through service queuing; an expired resource request cannot
start a fresh acquisition after leaving the queue.

`status` and the latest 64 durable `results` identify the service run and include
Notion REST attempts, observed REST HTTP entity bytes, unknown byte counts,
Source object and cat-file bytes, coalesced calls and errors. `http_accounting`
marks OAuth and Notion MCP HTTP as unmetered by these counters; they use the
existing MCP transport. A complete cost observation must include those requests
from the daemon HTTP ledger rather than treating them as zero. Source wire bytes
remain unknown.
Background work is part of the cost of consumption. Local collection reports
completion, retained paths or failure without hiding it behind a successful read.
Body content, credentials and unbounded traces do not enter these summaries.

`sync` returns the installed view and its separate `projection` observation.
`status` and `results` expose the latest projection observations by Library and
scope. A foreign entry leaves `state: "blocked"` with the exact conflict paths;
a filesystem failure leaves `state: "failed"` with its error code. Both preserve
the valid installed content and V. Moving the conflicting entry away and syncing
again repairs S without reacquiring unchanged content. `retained` reports owned
retired links that have not yet reached Trash. These observations are service
diagnostics, never a second Default authority. A late observation cannot replace
a newer projection attempt's diagnostics.

## References and retirement

A short local cross-process barrier protects reading V, checking selected
paths and recording an instance reservation. Acceptance changes reservation
to pin; cancellation releases only the candidate. GC takes the same barrier,
rechecks V, actual owned symlinks, live instance references, preparations and
unfinished management work, then moves unreferenced artifacts to a retired
area. Slow disposal occurs outside the barrier using the configured safe
retirement policy. Age alone cannot declare a process dead. PID and process birth
identity distinguish confirmed exit from a paused, live or unknown process.

Candidate reservations have a ten-minute acceptance deadline. Commit checks it
inside the barrier, removes an expired candidate durably and refuses its pin.
Accepted pins have no activity TTL. Confirmed exit starts the one-day recovery
window when first observed; explicit session closure starts it immediately.
Previous pins survive a later cancelled candidate. Missing bytes after retirement
require explicit reselection. The collector never resolves an unfinished
management operation or mistakes a stale observation pointer for a live reference.

## Pi

Pi consumes managed Default entries only from V and excludes S by ownership,
never by a user's skill name. The next independent user request adopts a new V.
Continuations, steering, retries and incomplete agent_end events do not.
Completion, command resolution and model directory use the accepted registry.
Directory metadata is not body delivery. Actual provider input must retain
complete root and Requires bytes and the existing delivery guards.

Native `/skill` expansion reads the real registered main file. The Broker verifies
that expansion and adds only the missing complete Requires bodies, preserving
existing provider delivery checks and accepted selection identity. A menu merely
reserves candidates. Handled, cancelled, expired or superseded input releases
them; only an accepted independent request commits pins. Ordinary user Skills
and builtins keep their own identity and paths. A cold local miss remains pending
until service publication and the next independent input; it never starts a
second remote owner inside Pi.

## Verification

The existing consumption Skill and `current-lifecycle` runner own these checks.
`LocalDistribution` covers late target/Requires publication, Default off/on,
complete installation, matching metadata, unknown observations and S revision.
`ReferenceHandoff` covers producer handoff, candidate acceptance/expiry, live
references, confirmed-exit recovery and V/S/unfinished-operation protection.
Their finite bounds and real guard mutations are recorded in the existing
coverage inventory. Actual Node/SQLite/process tests separately exercise hash,
mode, lock contention, SIGSTOP/SIGKILL, symlink ownership and recovery.

The service tests run a separate process and the real Store against the existing
HTTP fixture. Broker acceptance additionally requires the actual installed Pi,
native commands/completion/files and provider input. A source unit test, finite
model or zero-HTTP local call cannot substitute for those outcomes. Cost reports
include CLI, Broker and service work over the same observation interval.

## Cutover

SDK and consumer protocol changes are paired, with no compatibility reader.
Current production consumers, verification callers and daily bindings migrate
in this wave. Unique authored content, active references and unfinished
management operations are inventoried before retiring old paths. Temporary
conversion code is removed after the one-time migration. Completion requires
paired next commits, ordinary Pro/Mini/imile-win adoption across active profiles and an
independent audit of code, exports, processes, configuration, stores and docs.
