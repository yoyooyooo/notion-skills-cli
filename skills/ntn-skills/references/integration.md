# Discovery and integration

The CLI owns real-file installations and an independent user service for remote
consumption. Pi adopts the local Default directory into its native Skill registry;
explicit non-Default discovery uses the service. Host adapters own input acceptance,
activation and actual provider delivery. `ntn-skills skills`
discovers the guides included in the CLI package. Reading those guides does not
configure an adapter or inject remote instructions.

## Host consumption

Use the host's exact executable argv and Library scope. Default entries come
from the CLI local V index after complete installation, including Requires.
The next independent Pi input adopts a changed V; an active follow-up or steering
message keeps the current activity. Directory metadata alone does not deliver a body.

A complete main body already visible is sufficient for an introduction.
Read a requested reference from its containing-file ref and selected directory.
Use `files SNAPSHOT_ID` when the path is unknown. Preserve the successful
result's owner, snapshot, scope and freshness.

Inspection does not activate a Skill. Use selects a root and complete Requires
closure. Members remain lazy. A prepared response or enqueued payload does not
prove actual model delivery; truncated or failed content is not complete.

For product maintenance and Source sync, default to the guidance bundled with
the task's executable or paired SDK, including with a connected library.
The CLI reads `skills get ntn-skills-maintain` or
`skills get ntn-skills-sync`; no remote workflow search or Notion
copy is required. This does not select a write target or authorize writes.
Ordinary business Skill discovery remains in the selected Notion library.

If the user explicitly selects a Notion/team workflow, keep that exact
source/ref. Read inspects; apply it via Pi `notion_use(ref)` or CLI
`use REF --library LIBRARY_ID --json`, loading Requires unless already prepared.
Report unavailable adoption if neither route exists. When the startup directory
is pending or omits this explicitly requested non-Default workflow, query the
connected library explicitly. Failed or incomplete discovery, pending content
and denied access remain errors; never substitute a package copy.
Inspect the edited target without activating it. Same-name Notion content has
its own identity; it cannot claim the package default or replace an active
task's selected identity and content.

In Pi, with an enabled Notion source, Context Broker exposes `$ntn-skills@builtin`,
`$ntn-skills-maintain@builtin` and `$ntn-skills-sync@builtin` from its paired SDK.
Without an enabled source, it does not inject that catalog, Notion tools or
system guidance into Pi; explicit setup can still read the shell CLI's builtin guide.
Bundled reads need no credentials, Library, local configuration or cache. The
guides update with their package. Keep references with the selected owner:
ordinary `read --from` for Notion, `skills get NAME --path` for package content.
A native `Read skill://...` route exists only when the host registers it.

This current integration target is the paired CLI/SDK/Broker in Pi. OMP/Tern
host acceptance is deferred; their local Skill content can still be inventoried
for the user's Notion library. Do not infer host support from CLI URI support.

## Current selection and cache

The logical key is the Library ID plus stable Skill ID. Short `skill://architect`
author refs inherit the containing document's Library. Tool entry context can
come from an explicit database or default; it cannot override a document's owner.
Names and aliases are labels. Same IDs in different Libraries remain distinct.
Public record IDs are full current root refs. Fixed file refs add an exact path
and snapshot. Resolve their path in that manifest; do not supply `file_id`, use
an old path as a hint, or substitute a current file when selected bytes are absent.
The CLI, SDK and Broker use the same `ntn-skills/ref` parser at
`SKILL_REF_VERSION = 2`. Broker checks the selected module's version and hash.

Discovery metadata and adopted instructions have separate freshness. In Pi, a
requested verification after authoring can call
`notion_list({query: SKILL_ID, source: SOURCE_ID, refresh: true})` and inspect the
returned exact ref. The refresh queries the selected configured source; omission
of source uses the configured discovery scope. Do not combine refresh with an
old pagination cursor. It updates the directory without adopting newer bodies or
changing active task snapshots. Keep the returned observation freshness:
exhaustive coverage alone does not mean the observation is current after a write.
An explicit remote list refresh does not directly replace the managed Default
registry. The service publishes V, and Pi adopts it at its next independent input.
`read` and `notion_use` refresh options inspect/adopt content, not the directory.

A task keeps one selected tree until explicitly selecting current content again.
Already materialized bytes remain usable locally. A missing Source/resource byte
may be acquired only through its unchanged current declared owner and location.
A missing native selected byte cannot be reconstructed as an older body.

Current observations may reuse unchanged native bodies after complete metadata
checks. Native bodies also have an independent 24-hour recheck deadline.
`--refresh` reads those bodies again without fetching every unrequested raw
resource. Source files retain exact revision/hash/size/mode; reads never advance
a branch. Full Source manifests and Contributions define every Git path, including
scripts/tests absent from Files. Source reading-row deletion or reconstruction
does not change a selected source file identity. Source refs use paths; physical
file bindings remain authoritative for native/resource files. A Source/resource
reading projection does not control its bytes. A whole-file native/resource
takeover removes that path from the Source contribution, so missing old Source
bytes require reselection rather than fetching an obsolete authority.

Complete Default packages support native and offline reads without a service
request. A stopped service causes explicit remote work to return
`SERVICE_UNAVAILABLE`; use `service start` to resume it. SDK imports and Pi
sessions do not start a daemon.

All ordinary consumption is remotely read-only. No Record creation, body
projection, adoption or cleanup occurs during a read. Query POSTs are reads.
Current Name/Description changes can appear without changing file bytes or
content identity; an active immutable local selection retains its own metadata.

## Connection and local state

Authentication uses a nonempty saved token before `NOTION_API_TOKEN`.
`ctl config show` exposes presence only. Configure a token through trusted
stdin when requested, never command arguments or chat. A token's presence does
not establish validity or access to the selected library.

Use `NTN_SKILLS_CONFIG_HOME`, `NTN_SKILLS_HOME` and
`NTN_SKILLS_CACHE_HOME` for isolated tests. Do not copy personal configuration
or author caches into an independent consumer. A different local root does not
change remote permissions.

`NOTION_API_BASE_URL` is a trusted API origin and part of credential scope.
Do not change it to bypass an access error. Avoid logging credentials or signed
resource URLs. Cached local content is not evidence of current remote permission.

`ctl cache status` inspects local cache state. Cache configuration and reclamation
are explicit local actions; consult their current schema only when needed.
Clearing state is not the default fix for an active selection or stale host
metadata.

## Diagnose discovery and loading

| Symptom | Check and action |
| --- | --- |
| Default directory pending | Check `service status/results`, synchronize the selected Library, then use the next independent Pi input. Do not create a second remote discovery owner. |
| Service unavailable | Start the installed user service; installed local reads and builtin guidance remain available. |
| Expected workflow absent | Inspect coverage and failed sources; broaden query or select the exact known database. Search absence is not workspace absence. |
| Just-authored Skill absent from Pi discovery | Refresh the configured source with notion_list refresh:true, then inspect its exact returned ref. Keep existing task pins. Repeating a cached empty query or refreshing only the CLI does not prove host discovery. |
| Short ref reports LIBRARY_CONTEXT_REQUIRED | Supply the Library root, `default_library`, or the exact containing-file ref. Never infer a Library from one search result. |
| Same name matches several pages | Select the intended database or exact returned ref; preserve each identity. |
| Current schema required | Keep the precise error and affected entry. Current descriptor conversion is a management task; another reader must not mask it. |
| Current operation pending | Inspect its current state and operation ID with library files; do not mark ready by hand. |
| Content appears old | Distinguish host metadata, a bounded observation, an active selection and the Source's selected revision. Ordinary `read --refresh` validates the current descriptor; it does not advance a Git Source or install a newer package. |
| A Notion workflow differs from package guidance | Keep its own authority and exact identity. Package guidance and business workflows have separate owners. Refresh a business Source and its reading projection only when requested, preserving task selections and human metadata. |
| Selected file is missing | Inspect the selection's directory and current exact descriptor. Re-select when the old local bytes are unavailable; do not substitute a newer file silently. |
| Native tool rejects skill URI | Check the host adapter; use the supplied CLI until its native route exists. |
| Bundled guide missing | Run `skills list` with the task's executable. For Pi, check the paired Broker/package identity and exact `@builtin` token. |
| Authentication or access fails | Check existing token precedence, intended workspace and sanitized doctor output. Do not expose or silently replace credentials. |
| Reading page looks complete but bytes differ | Inspect its Content authority. Generated reading pages do not replace the exact Source/resource bytes. |

Follow the current installed parser and supplied host interface. Report actual
configuration, current read and model delivery separately. Loading succeeded
only when the necessary complete content was actually returned.

When summarizing a readback, retain exact page/ref, snapshot, path, source,
content byte count/hash, range or has_more, and effects. Check the content field,
not keywords in serialized metadata. A compact summary must still bind the bytes
to the requested owner and say whether the delivered body is complete.
