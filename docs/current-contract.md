# Current library contract

This is the implementation contract for the single `next` line. Notion owns current
management decisions and Notion-authored content. Git-only, mixed and Notion-native
Skills share this contract. The system does not retain content versions, page
generations, historical graph releases or permanent recovery pins.

This document defines current behavior and implementation constraints. Use the
[verification review](maintenance-verification-review.md) for checks and the
[verification contracts](https://github.com/yoyooyooo/notion-skills-cli/blob/next/docs/verification-contracts.md) for evidence boundaries.
Delivery progress and individual run results belong to the corresponding issue or
PR. A source implementation or an earlier installation does not establish that a
particular Notion library has been converted or its reading pages projected.

## One current owner for each fact

Product maintenance and Source sync default to the Builtin guidance of the
executable or paired SDK actually used for the task. A connected library does
not change that default or require a remote workflow search. Ordinary business
Skill discovery stays in the selected Notion library. Package guidance neither
chooses the target library nor grants write permission.

An explicitly selected Notion/team workflow retains its source and exact ref.
Read inspects; Pi `notion_use` or CLI `use` loads its complete Requires before
application, unless already prepared. Report unsupported adoption and preserve
failed/incomplete discovery, pending content and access errors; do not substitute
package guidance. Inspecting the edited target does not activate it. Same-name
Notion content cannot claim package identity or override the default. An existing
task keeps its selected identity and content until explicitly changed.

Bundled product Skills belong to the installed package. `skills` lists them,
`skills get NAME` reads their Markdown, and `skills path NAME` locates their
actual directory. `--full` includes supporting files; `--path` selects one file;
`--json` selects structured output. These reads require no Notion credentials,
Library, configuration or cache and create no application state. The package
version supplies both the CLI and its guidance. There is no separate Skill
installation, distribution registry, update or Notion projection lifecycle.
Updating the package does not advance a business Source, regenerate its reading
pages or change an active task's selection. Source refresh preserves human
Name/Description choices. Verify packaged bytes, CLI/Broker pairing and model
delivery at their respective boundaries.

| Table | Current responsibility | Authoritative writer | Rebuildable display |
| --- | --- | --- | --- |
| Skills | Stable Skill/Router/Prompt identity, management metadata, enablement, default discovery, main-file binding, Members and Requires | Human metadata edits and the current management kernel; identity and relationship changes use that kernel | Source-backed main-body rendering and supporting-file navigation |
| Files | Notion-owned supporting files and selected Source reading documents, with exact Skill owner, File ID, path and Content | Current management kernel; native author bodies remain directly editable in Notion | Rebuildable Source reading rows and bodies; resource text rendering |
| Sources | Current provider, location, selected revision, selected members, target mappings and file exclusions | Current source-management kernel | Last-check result and reciprocal navigation |
| Records | Necessary current exact-byte objects, one current Profile configuration, and unfinished management intents | The corresponding resource, Profile or operation writer | Human labels; no content history |

Every current registered library has all four tables, registered Members/Requires,
Skills and Records Origin relations, and the Files Origin rollup. A purely
Notion-authored library leaves Sources empty. Normal discovery, consumption,
management and initialization reject an incomplete older layout; the independent
read-only extractor does not admit it into the current runtime.

A Library is identified by its root page's canonical UUID. `ctl library init
--parent CONTAINER` creates that root and four direct child databases. The sole
v2 descriptor remains in the Skills database description; it names `library_id`,
the original `operation_id`, and exact database/data-source/property bindings.
It does not duplicate the root as `parent_page_id` or create a second registry.
Resolving a root enumerates all direct children and independently verifies the
root, each table's actual parent, each data source's owner, and stable fields.
Ordinary docs, subpages, and helper tables are allowed. A copied descriptor,
missing table, duplicate role, incomplete pagination, or replaced binding fails.

Clients retain `library.library_id`, use `--library` everywhere, and may set
`default_library` for unscoped consumption. Bare list reads that selected Library;
`list --all` explicitly requests discovery with non-exhaustive search coverage.
Complete refs carry their own root; explicit selector conflicts fail before
content lookup. Writers require a deliberate target and retain the original
root, four-table bindings, input and Store across apply/resume. Replacing a table
under the same root invalidates an old operation; it never changes its target.

Init success means a verified structure at the last observation. Its next argv
is a read-only list and an empty Library is valid. Init does not seed content,
save defaults or configure a host. A new init creates a new root; `init --library`
and `inspect --library` attach read-only. The original operation's marker is part
of the atomic root CREATE. Unknown creation is reconciled, never inferred from
a matching title or replayed from absence. Retained root and table identities
are monotonic. These observations and local locks are not cross-machine CAS.
See [Library roots and selection](library-roots.md).

The main document lives on the Skills page. Its stable `Main File ID` participates
in the same file namespace, but Files does not contain another editable main
document. Every Notion-owned supporting path has one authoritative Files row.
Source supporting rows are a reading selection: they may be absent, stale or
rebuilt without removing files from consumption. The complete Source manifest and
current Contributions define all effective Git paths, including scripts and tests.
The consumer merges that tree with native/resource authority in the same namespace.

Use registered property IDs for access. Display names, including names ending in
`1`, are not identities or sufficient evidence for deletion. The cutover resolves
each actual property ID once, preserves the chosen binding, and removes duplicate
properties only after their current data and inbound relationships have been
accounted for.

## Fields and relationships

### Author intent and CLI-owned registration

The public authoring boundary is `ctl library skill create|update|register|remove`.
An Agent supplies content and author decisions; it does not populate internal
Notion columns to make a page consumable. The four registered table roles remain
Skills, Files, Sources and Records. A visible three-table layout does not redefine
that registration, and a pure native Skill needs no synthetic Source.

| Field responsibility | Current values | Management rule |
| --- | --- | --- |
| Author content and discovery | Native page body, Name, Description, Kind and Tags | Preserve authored content and unspecified metadata; changing display metadata does not rewrite frontmatter |
| Author policy and relationships | Enabled, Default Context, Members, Requires; optional user 日用 and 期望删除 fields | Accept explicit supported author options; preserve unmentioned policies and custom fields |
| Required consumption bindings | Skill ID, Main File ID, supporting File ID/Path/Skill, Content | CLI allocates or validates stable identities, canonical paths, one owner and authority; no title-based identity inference |
| Native file metadata | Content.kind=native, frontmatter and mode | CLI stores declared file metadata; register preserves an existing page body and uses empty stored frontmatter when Content is missing |
| Finite operation state | Skills Current State/Operation, Sources Status/Operation, current Operation Records | Only the finite writer changes or retires these fields; an Agent never clears them to bypass incomplete work |
| Resource and upstream facts | Resource Records; Sources selected manifest, revision and Contributions | Their corresponding writers own exact bytes and source authority; they are not manual registration inputs |

The optional 日用 and 期望删除 checkboxes are existing author policy, not required
native consumption fields. Daily selection resolves their actual schema IDs;
ordinary Skill creation or registration does not invent them. Property display
names do not authorize changing a different registered binding.

### Skills

Keep `Name`, `Description`, `Kind`, `Tags`, `Enabled`, `Default Context`, `Skill ID`,
`Main File ID`, `Members` and `Requires`. Name and Description manage discovery;
they do not silently rewrite source bytes or a file's authored frontmatter.

`Content` holds the main file's current descriptor. `Current State` and `Operation`
decode into either `ready` with no operation, or `applying` / `attention` with one
stable current operation ID. A normal reader stops before body acquisition when
the Skill is not ready. Inspection may return that state for explicit management;
it does not load an old operation journal or reconcile it as a read side effect.

The main file has the same current authority/content descriptor as a supporting
file. Its page body is either the current native author body or a generated reading
projection. The descriptor makes that distinction explicit. Editing a generated
page does not silently transfer authority.

`Supporting Files` is the reciprocal Files-to-Skill relationship. `Origin` names
current Source contributions; native Skills do not need an artificial Source.
Source membership and mount mappings belong to the current contribution, not to a
historical import or publication record. Multiple Sources may contribute to one
Skill, but two contributors cannot claim the same effective path without an
explicit whole-file override.

Retire old `Source` values that select snapshot/archive carriers, `Source Archive`
attachments, publication status/proof fields, and the old `Projection` ownership
marker. A display fingerprint may be retained as disposable projection metadata;
it cannot decide file ownership. Replace the text `References` mirror with current
typed Members/Requires and body references where those carry the intended meaning.
Do not keep both an editable relation and an independently authoritative JSON copy.

### Files and main-file descriptors

Keep `Name` as display, `File ID` as stable identity, `Path` as a canonical relative
path and `Skill` as exactly one owner. Store one `Content` JSON descriptor. Its
discriminant determines authority and representation, so a separately editable
Authority or Status column cannot drift from the locator:

| Current authority and representation | Bytes come from | What the Notion body means |
| --- | --- | --- |
| Notion native Markdown | Current page body plus explicitly stored current file metadata | Editable author content |
| Notion exact resource | Current Records resource locator and exact size/hash/mode | Generated full text for readable resources; non-text display is optional |
| Selected Source file | Complete current Source manifest and contribution mapping/exclusions | Generated full text for selected reading documents; no row is required for other Git files |

The one accepted descriptor union is:

```ts
type Content =
  | { kind: "native"; mode: "100644" | "100755"; frontmatter: string }
  | { kind: "resource"; object_id: string; sha256: string; bytes: number; mode: "100644" | "100755" }
  | { kind: "source"; source_id: string; revision: string; source_path: string; sha256: string; bytes: number; mode: "100644" | "100755" }
```

`native` and `resource` are Notion-owned. A native header is exact current file
metadata; an empty string means known absence. It has no stored body hash to block
a human edit. Resource and Source descriptors require a complete hash, byte count
and mode before publication. An absent descriptor returns `CURRENT_SCHEMA_REQUIRED`
with `next=migrate_current_content`; no Projection, event or title fallback exists.

Authority describes who controls the file. Representation describes how its bytes
are stored. A resource managed by Notion is still Notion-owned even when its exact
bytes are in Records and its Files body is generated. The UI and CLI must say which
body is editable author content. They must never infer authority from whether a
page has Markdown, from its title, or from the presence of a projection hash.

The descriptor contains only applicable current facts: representation, mode,
current native frontmatter where needed, current resource locator or current
Source/path binding. Raw resource and source descriptors include exact byte size
and content identity. Native author bodies are hashed after reading; a stale
stored hash must not prevent a direct Notion edit from being read. Reading that edit
writes only disposable local cache data, never an adoption event or remote object.

All native writers share structural Markdown equivalence, including daily
create/update, explicit native import and Source takeover. Supported UTF-8 input
may use LF/CRLF and a terminal newline. Admission rejects unsupported syntax;
complete Notion readback must retain text, code payloads, link destinations and
supported document structure. Formatting-only differences can complete and are
reported through `native.verified` and `native.normalized_paths`. Lost content,
changed meaning or an unconfirmed full body cannot publish ready.

For `.md` and `.markdown` paths, the native transport folds ordinary soft line
wraps and line endings inside Markdown code spans to spaces, following their
CommonMark meaning. Other explicitly selected native paths retain their previous
text transport: CRLF becomes LF without folding line boundaries. Explicit hard
breaks, fenced code payloads and native `<code>` literals stay unchanged. Link
destinations retain their targets, with the native Skill hyperlink spelling
described below. The complete structure must still match before any write. Readback
also recognizes the attribute-free `<p>` paragraph wrapper that Notion emits for
list children; its inline body remains one paragraph. A literal `<br>` inside
code is content, not a line-break spelling, and cannot pass as a space.
The observed Notion code-block label normalization from `sh` to `bash` is also
accepted with an exact code payload. This concerns the presentation label;
POSIX `sh` and Bash interpreters are not interchangeable.
Admission and remote readback are separate boundaries. A Notion representation
outside this decoder, including the observed multi-paragraph `<quote>` wrapper,
still leaves the operation unfinished even if its original Markdown was admitted.
Native authoring does not promise lossless support for every Markdown construct.

Notion may turn ordinary technical identifiers, such as the filename `SKILL.md`
or option name `options.storage`, into external links. A backslash-escaped
filename can still acquire a link. For `.md` and `.markdown` writes, the writer
keeps the existing Markdown structure transport and can then correct that exact
plain-text span through the block's explicit `rich_text` link field. It first
binds the complete observed Markdown structure and physical block inventory to
the original author intent. Only an added HTTP link for the same domain-like
plain text is eligible; original links, code, styles, text and structure remain
exact requirements. An unrelated difference or incomplete block binding leaves
the operation unfinished.

### Native Skill hyperlinks

The Markdown endpoint can also drop an authored `skill://` hyperlink while
retaining its label. A precisely matched, valid Skill URL with no link title can
be restored through the same rich-text correction. No other lost destination is
inferred. Notion has rejected pathless and extensionless Skill URLs through this
endpoint, even though those references are valid in the Skill protocol.

The native rich-text request adds the ordinary, canceling POSIX path pair
`/entrypoint.md/..` immediately after the Skill ID. For example,
`skill://router?library=ROOT` is transported as
`skill://router/entrypoint.md/..?library=ROOT`; `ROOT` here stands for the actual
Library UUID. This does not choose a file called `entrypoint.md` or `SKILL.md`.
The original reference still selects the target's declared entrypoint, including
a Router or Prompt. Explicit paths, Library context and fixed snapshot selection
keep their original meaning. The writer does not read the target Library to
construct this representation.

Each raw Markdown or rich-text hyperlink boundary decodes at most one exact
prefix, only when both complete references validate and have the same Skill ID,
Library scope, path and snapshot selection. Encoding adds exactly one layer to
that decoded inline span, so an authored prefix, including a repeated prefix,
does not grow on repeated writes. Other path spellings and the raw authority and
query remain unchanged. Image sources, prose and literal code do not receive
this equivalence. Complete link definitions, labels, titles, formatting and the
rest of the document still participate in final readback.

The correction uses the same finite operation, input fingerprint and invocation
budget. Each block request is rebuilt from the original spans; after an unknown
response, the same-input resume observes that exact action before any retry.
The original Markdown request is unchanged. An older unresolved correction whose
exact request fingerprint differs remains blocked; an upgrade cannot rewrite its
pending request. A definitively rejected correction can continue through the
original operation's normal recovery path.
Only complete final Markdown readback can verify the native file and permit
ready. Ordinary reads never repair content. Author inline code when code styling
is intended; plain text does not need that styling to preserve its meaning.

The original input bytes/hash and operation fingerprint remain fixed. Stored
frontmatter and executable mode remain exact. Native reads and exports use the
actual current Notion body, so native authoring does not promise original Markdown
byte equality. Repeating equivalent content makes zero semantic writes. Choose
an exact resource when source spelling or arbitrary original bytes matter;
failure never silently changes authority or falls back to a resource. No content
version is retained to support normalization.

`following/custom/tombstone` event-derived status is retired. Authority is direct.
An explicit consumption deletion records the exact upstream path exclusion in
the current Source contribution so refresh cannot resurrect it. Archiving a Source
reading row only removes its presentation; it does not exclude that path from
consumption or change the contribution. This
exclusion contains no old file bytes. Renaming a source-backed file updates its
current mapping while preserving File ID; it does not leave an old-path file row.

An explicit whole-file takeover changes authority to Notion after writing and
checking the complete selected file. It preserves File ID, physical page and Path,
and excludes the exact member-relative path in its current contribution.
Restore-follow explicitly selects a Source/path and uses its currently selected
original. It may overwrite customization without keeping a backup. No permanent
old origin is retained: Skills.Origin is recomputed from effective Source files.

Current Source apply/refresh coordinates file mapping and exclusions through
`Sources.Contributions`. `Sources.Selection.exclude` selects member roots; it is
not a per-file exclusion mechanism. Source takeover/restore-follow and lifecycle
commands own their explicit management scope. Complete local import refuses to
replace Source-owned files or bypass their contributions.

### Sources

The current Source contains provider/location, a concrete selected revision,
member selection, contribution mapping and exact file exclusions.
`Ref` may express the desired upstream branch/tag; `Last Revision` identifies the
resolved content selection. Ordinary reads do not advance it. A source check may
report a newer revision; only authorized management applies it.

Reuse existing Provider, Location, Ref, Selection, Options, Enabled and Policy
bindings where their meanings fit. `Last Revision` becomes the current selected
revision rather than a history cursor. Policy admits only manual and pinned;
there is no automatic refresh scheduler or inert storage-selection option.
`Contributions` holds the complete member-to-stable-Skill assignments, mount paths,
exact member-relative mappings and persistent file exclusions. It is separate
from the provider plan: changing an exclusion does not change that plan's hash.
`Status` and `Operation` use the same ready/empty or applying/attention/one-intent
state as Skills. Ordinary Source acquisition rejects unfinished or invalid state.
Source definitions, member roots and contributions must be reconstructible from
Notion with an empty local cache. Machine paths and credentials remain local
bindings; a missing binding fails explicitly and does not authorize uploading
private local bytes.

A Source needs a complete current manifest. Keep a bounded manifest inline or use
a current exact-resource locator for a large manifest; do not add a manifest-history
table. Shared targets retain each Source's separate contribution. Enabled controls
ordinary consumption eligibility. Disabling a Source preserves file authority,
reading projections and each Skill's enabled value. It does not mean pausing a
scheduler. Removal requires no effective Source contributions, current Content or Origin references and
never silently deletes Skills or converts their files.

The current reader decodes Sources `Content` as `{version: 1, plan}`. The plan owns
the complete selected provider layout and exact upstream identities. `Last Revision`
is the SHA-256 fingerprint of its normalized current plan. Each source-owned File
selects the stable Source ID, that fingerprint and its source path. The underlying
Git commit or other provider identity remains inside the plan; the fingerprint is
not a content-version history or an instruction to follow a moving branch.

Routers retain their explicitly authored membership. Requires expands mandatory
Skill dependencies; Members provides candidates. Disabled content and permission-denied
content remain distinct results, and a failing dependency identifies its owner.

### Records

Only three durable kinds are needed at the target boundary:

| Kind | Current key and owner | Lifetime |
| --- | --- | --- |
| Resource | Exact current object/chunk identity plus the current Skill/File or Source owner | While referenced by current data or an unfinished authorized write |
| Profile | Stable library/Profile ID; current name, enabled state, default View and freshness rules | One current record, updated in place |
| Operation | Stable current intent ID and its exact affected owner/path set | Only while needed to finish, reconcile or abandon that intent |

Hash, size and mode verify current bytes. They do not promise historical retrieval.
The current resource implementation uses one Record. Readable originals of at
most 32 KiB may be inline Base64. Opaque files and larger originals use the
registered `Resource` attachment, up to 64 MiB of original bytes. Unsupported
upload types use a deterministic ZIP containing that one original path and mode.
The reader checks both the container and extracted original, and export restores
the original bytes. This is a current original, not a Skill bundle or history.
The payload describes current hash, size, mode and storage representation.
It never stores an expiring download URL as identity. The attachment response,
host, timeout, byte bound and final hash are checked before accepting bytes.
Replacing a resource may create its current object before switching the pointer;
unreferenced old objects are collected after checking current and unfinished-write
references. No old pointer or snapshot is retained to preserve a version.

A Profile has no parent revision or revision graph. A current fingerprint may
detect a changed baseline for a management action; it is not a stored predecessor
or a distributed compare-and-swap guarantee. Multiple current rows for one stable
Profile ID are a duplicate to reconcile, not competing branches to replay.

The target removes `file_event`, `snapshot`, `archive`, historical Source bundles,
original-review/completion chains and Profile revision rows. Old `object` rows are
not all garbage: first move any uniquely current bytes they still hold, then
remove the obsolete carrier and all its references.

## Current operations and state

The operation result distinguishes budget exhaustion, user cancellation, partial
success, conflict and unknown remote outcome. The persistent states stay small:

```mermaid
stateDiagram-v2
    [*] --> Ready
    Ready --> Applying: Authorized current intent
    Applying --> Ready: Current result complete
    Applying --> Attention: Partial or unknown
    Attention --> Applying: Reconcile remaining scope
    Attention --> Ready: Verify current result or abandon and clean
```

`Ready` is established from the actual current scope, required relationships and
usable content. A missing old ACK, ancestor event or historical completion cannot
invalidate an already-correct current result. An affected incomplete Skill cannot
be reported as a complete tree; unrelated ready members remain usable.

For unknown CREATE outcomes, query the exact stable current identity before any
retry. For replacement, compare current intended content and reconcile only the
remaining work. Do not reconstruct an old success claim. A completed or explicitly
abandoned intent is removed after its current effects and any late duplicate have
been accounted for. There is no second permanent acceptance/completion ceremony.

Notion property writes, `last_edited_time` and local mutexes are not distributed
CAS. Overlapping writers must stop or surface a conflict. The cutover stops old
writers before converting their data. This contract does not introduce a central
coordinator or promise atomic publication of an entire multi-Skill Source batch.

## Consumer and reading projection

One reference protocol identifies a Skill by its Library root page UUID and
stable Skill ID. `ContentRecord.id` is a full current root URI; `locator.type:
"shared_skill"` only identifies the Notion adapter. Short author refs inherit the
containing Library. Tool entry defaults do not change document-relative scope.
Fixed refs carry the owner and snapshot, and resolve an exact path in the selected
manifest. A source file may have a frozen acquisition route without a Files row.
See [the reference contract](skill-reference-redesign.md). Old identity strings,
name fallbacks and public `file_id` parameters are not alternate reader paths.

List, read, use, resource read and export perform zero semantic remote writes.
They do not repair pages, retain history, update a selected Source or clear residue.
Management owns those actions. A current reader only needs current identities,
permissions, relationships, selected Source data and usable bytes.

Keep a complete file directory separate from the set of locally materialized
paths. Fetch the entry first, then exact requested files. Acquisition v5 has one
library binding and per-file source or resource routes. Each source route carries
its own stable Source ID, current revision and source path, so one Skill can read
multiple declared Sources. There is no singleton source or Git-only reader branch.
It has one accepted schema; old acquisition decoders are removed.
Protocol numbers identify incompatible wire formats, not content versions.

Validate local Markdown references against the complete current file tree. Ordinary
links may identify files or real directories derived from those file paths, with
or without a trailing slash; they do not require an invented README. Images must
identify files. Missing targets and unsafe paths remain errors. Escaped HTML is
literal authored text, not a link attribute. A cross-Skill relative path is resolved
only when the containing file has reliable current Source authority: its frozen
Source revision and original repository path must map through one current
contribution to an exact target. Otherwise use an explicit stable Skill reference.
Resolve Source paths before applying contribution mounts or renames; a coincidental
local-path match cannot override a valid repository address. Only when resolving
the original Source-relative path escapes the repository root may the reader
select a native companion through an exact File binding in the same owner's
fixed snapshot. That target must have no Source route. A valid repository address
whose target is missing, excluded or ambiguous does not permit this fallback.
A Source path with multiple mapped destinations is ambiguous rather than first-match wins.
Display names and adjacent cache directories do not establish identity. A local
import has no Source context merely because its files came from a repository.

`read --from` and SDK `resolveReference` share the same containing-file resolver.
The SDK requires a fixed canonical containing File ref and returns identity before
the host selects the target's own snapshot. Pi preserves an already selected target
pin. Resolution does not activate instructions, expand Requires or write relationships.

The public SDK requires `SDK_VERSION=4`, consumer contract 2 and resource-read
contract 2. Each prepared entry names its real CLI-owned artifact directory and
entry path. Online consumption has one independent user-service owner; SDK import
starts no daemon, timer or remote observer. Pure installed consumption and local
reference handoff work without that service. Source management remains separate.
Ordinary fixed file reads, inventories and complete exports also use the installed
Store directly, without RPC or an offline flag. Only a declared missing file or
an explicit current cross-member relationship needs the service; denied, corrupt
or unknown fixed selections are not repaired by remote reselection.
See [local distribution](local-distribution.md) and [the SDK contract](protocol.md#sdk-4).

A task selection may retain its exact directory and bytes in local cache for
consistent delivery. If that local selection or required content has gone, return
an actionable reselection error. Never replace missing selected bytes with later
page content, revive a remote historical snapshot, or promise permanent/cross-machine
recovery. A historical snapshot cannot be reintroduced under a generic Source kind.

Pure reading columns, generated layout and unrelated library-property bindings
must not change effective content identity. Hash content, path/mode, authority,
selected source revision and required consumption semantics. Refresh current
display metadata separately; a cache hit must not freeze an obsolete owner
descriptor or undo a known permission denial.

Rebuilding a Notion Skill page preserves its stable Skill identity. Once a current
read verifies the replacement page, discard native-body observations from the old
physical page and read the replacement's bodies. The same logical cache owner and
monotonic generation fence apply: an older completion cannot overwrite the newer
page, and equal generations cannot name different pages. Scope, library and stable
Skill mismatches remain errors. Fixed local selections retain their original
bindings; ordinary current refresh does not require clearing the Store.
The consumption version includes the exact Skill owner locator and physical
Notion-owned File bindings. Source identity is its current contribution, revision,
source path and exact bytes/mode; Source reading page IDs do not enter content
identity. Source fixed refs use paths without a presentation File ID. Rebuilding
a Source supporting projection leaves its selected consumption identity unchanged.
Rebuilding an authoritative Notion owner or File still creates a new selection.
An opaque snapshot ID identifies the complete local selection, including its
observed record metadata. Name, Description, Default Context or Enabled changes
can therefore select a new snapshot without changing content `version_id` or
file hashes. Repeated identical selections reuse their ID. Previously selected
metadata and bytes remain bound to their original local manifest; a later
directory observation cannot replace them or invalidate an intermediate session.
Materialized fixed references retain exact bytes and authorization scope in the
one artifact Store. Production accepts only the current record-bound identity
formula. Any required conversion is a one-time cutover action, not a retained
reader. Candidate reservations expire; accepted pins remain protected while the
instance is live or its state is unknown, followed by bounded recovery after
confirmed exit. Missing retained bytes require explicit reselection.

Source manifests and Contributions define the complete consumption directory.
Source reading rows and generated bodies are not required for list/read/use/export
or cold acquisition. Cold Source reads validate current contribution membership,
authority, revision and exact path/hash/bytes/mode; a native takeover invalidates
the former Source route even when the Source revision itself did not change.
Native/resource files retain their physical Notion authority. Native bodies are
necessary current content and are verified before ready.

Explicit `ctl library projection` runs after synchronization or import. It always
retains the main document. For Source supporting files it includes `**/*.md` by
default and excludes test, fixture, dependency and generated directories. Repeated
`--include` and `--exclude` globs replace their respective defaults. This reading
policy never changes Contributions.exclude or the Git consumption tree. Notion-owned
native/resource files are outside this filter: native bodies are verified without
replacement and readable resources retain complete text.

Daily acceptance requires complete main and selected reading document bodies,
including missing-page reconstruction and readback. Truncation, hash-only notes,
a download link or a cache path do not count as selected text coverage. Excluded
Source paths are reported separately and remain fully consumable. Non-text
Notion-owned originals are reported as skipped; binary presentation is optional.

Explicit export supports a whole Skill or an explicit path set, preserving complete
selected bytes and modes. Missing paths, unsafe paths, collisions and cancellation
are reported accurately. Export/edit/import replaces current selected content
through the same management writer. There is no separate backup/version subsystem.

Pi is the first daily host. Its managed Default directory comes only from the
local V index; its actual native registry, commands, completion and file reads use
the corresponding installed paths. The next independent input can adopt a new V,
while active continuations and accepted bindings remain fixed. Explicit remote
discovery and consumption go through the paired SDK and independent service.
The CLI remains available for management and diagnostics.
OMP/Tern adaptation and host acceptance are deferred. Their local Skill content
still belongs in the Pro migration inventory.

## Requests, cleanup and the finite cutover

Preserve the existing request engine, complete pagination, scoped metadata batches,
TTL cache, read coalescing and request attribution. A limit applies to one invocation,
including its retries and children. A resumed invocation gets a new budget. A
partial page or exhausted budget cannot establish absence, authorize deletion or
claim a complete inventory. Fetch only changed/requested bodies after metadata
admission; do not scan Records history to answer a current read.

A new process may reuse a complete, unexpired Skill and Requires graph from the
shared local Store when its credential, API origin, account scope and Library
match. A valid cache hit performs no HTTP request and retains the original
`validated_at`; reading it does not extend its TTL. Local scope selection only
identifies a cache candidate. Each node still checks freshness, complete selected
bytes and known exact denials. Explicit refresh, expired observations, missing
bytes or an unknown credential scope require explicit online admission through the
service. Pure local APIs never start it or fall back remotely. A known denial
continues to block the corresponding selection, including fixed cached reads.

The implementation proceeds on `next` without compatibility readers, dual writers,
legacy flags or a parallel daily protocol:

1. Freeze the current field/owner contract and stop old writers for the selected
   cutover scope. Build the paired CLI/SDK/Broker artifact from that contract.
2. Run a finite conversion that reads old carriers only to extract current unique
   content and current management intent. Old plans, receipts and caches do not
   become authority for the new model.
3. Write complete current rows and original content. Verify the selected daily
   scope, full paths, bytes/modes, relationships and ordinary zero-write reads.
   Generated reading projections do not delay consumption.
4. Remove replaced runtime readers, writers, APIs, commands, flags, configuration
   decoders, callers, dedicated tests and guides in the same implementation wave.
   Remove each completed batch's one-time conversion entry and runtime admission
   wiring. Unmigrated non-daily rows do not justify retaining an old runtime path.
   Notion projection and unrelated old-data cleanup remain separate work. Keep
   existing local Skills and host registrations until their selected replacement
   has been verified; isolate Pi verification with `pi -ns`.
5. Clear incompatible disposable sessions/caches and select current content. Keep
   any still-unique local author copy until that item has a verified current home.

Local SQLite has one current physical schema. Its file-header application ID is
checked with a read-only file handle before opening the database driver. A retired
database returns `STATE_CUTOVER_REQUIRED`; it is not migrated, cleared or opened in
WAL mode. Choose an explicit fresh `NTN_SKILLS_HOME`. If the configuration still
contains retired sync or upstream bindings, also choose a fresh
`NTN_SKILLS_CONFIG_HOME`. Keep the old database, sidecars and objects unchanged for
the finite read-only extractor. Changing only `NTN_SKILLS_CACHE_HOME` does not move
the state database. Current pending operations and fixed local content survive
normal process restarts within the current schema; an old operation is not silently
reinterpreted as a new one. This schema boundary is not content version management.

A cutover inventory distinguishes active local assets and real host registrations
from copies in old worktrees, package caches and verification exports. Physical
`SKILL.md` counts are not the migration denominator. Keep uninspected scopes and
unrelated Agent/provider configuration separate from the selected Skill inventory.

Use the existing verification Skills and the
[bounded current-convergence journey](https://github.com/yoyooyooo/notion-skills-cli/blob/next/.cursor/skills/verify-ntn-skills/features/current-convergence.md).
Select the checks for the changed boundary and their stop conditions. Actual
Notion → CLI/SDK → Pi use and scoped residue inspection have separate results;
first use of one library does not establish a machine-wide migration.

## Current management behavior

Current tree assembly reads complete Source manifests and Contributions, then
merges Notion-owned Skills/Files `Content`. Physical Source rows only describe
reading projections. Native reads use a disposable local body observation.
They never query event DAGs, adopt edits, reconcile operations or require original
completion records. Current native alias completion remains a read-only fidelity
check for actual unsupported Notion export nodes; it is not a historical operation
gate. Acquisition v5 checks current ownership and locators before obtaining missing
selected resource or Source bytes. Old cached selections require reselection.

The Promise SDK exposes only `SDK_VERSION=4`. Ordinary consumption always rejects
remote writes; the old `readOnly` option is rejected before a runtime starts.
Broker requires the matching SDK and package manifest. It does not load an older
SDK or use a CLI consumer fallback. Local ZIP exports follow the portable tree's
128 MiB expanded-size and 10,000-entry limits; remote upload limits do not constrain
local backups.

Current Profile management replaces one stable Record page in place. Fingerprints
describe current rules; duplicate pages fail, unknown writes reconcile without
replay, and completion clears finite local pending state. The public route is
`ctl library profile`, singular.

The registered CLI exposes current consumption, library initialization,
inspection, native daily management, complete current import, Source apply/refresh,
text projection, Profiles and local configuration.

`ctl library skill create INPUT --library LIBRARY_ID --skill-id ID` creates the complete
input with `.md`/`.markdown` files native and other files resource-backed.
`skill update TARGET --input LOCAL [--path PATH]` changes the main by default or
one selected file; repeated `--file PATH=LOCAL` and `--remove-file PATH` declare
supporting changes. The CLI preserves unmentioned files through their current
bindings and bodies rather than exporting and overwriting the whole tree.
Author options change name, description, Enabled, Default Context, Members or
Requires explicitly; omitted fields are retained. A single empty Members/Requires
argument clears the set. TARGET accepts exact page IDs/URLs or stable Skill IDs,
never a display-title match.

`skill register PAGE_ID --library LIBRARY_ID` only registers an existing page in the exact
Skills data source. It preserves body text, including any frontmatter-looking
text in that body. Missing Content becomes native/frontmatter empty/mode 100644;
valid native Content remains. Missing Kind defaults to skill, while an existing
valid Kind remains. Missing Skill ID defaults to `skill-` plus the page UUID
without hyphens; an explicit --skill-id may supply it. Main and supporting File
identities are supplied or validated by the CLI. Valid existing Name/Description
are retained; missing business metadata requires explicit author values.
New registration defaults Enabled true and Default Context false; registered
author policies are preserved unless explicitly selected. Supporting native rows
need valid explicit paths and exactly one owner. Complete valid native registration
is unchanged; foreign pages, ambiguous bindings and resource/Source authority
conversion are refused.

`skill remove TARGET --library LIBRARY_ID` owns supporting Files, unused owned resources
and incoming same-library Members/Requires cleanup before moving the owner to
Trash. It preserves referencing Skills and all other relation targets. Complete
relation pagination, operation conflicts and Notion's replacement limit are
checked before mutation. Profile v2 has no Skill membership and is untouched.
Prose links and external pages are not rewritten. This finite removal is not a
whole-workspace cleanup or an implicit change to Source declarations.
Source-owned content or contributions require Source management. Completed
removal reports `status: removed, cleanup_verified: true`. Without a pending
intent, an already trashed exact page returns `already_trashed` with zero writes
and `cleanup_verified: false`; an absent stable ID returns `not_found` with
`cleanup_verified: false`. Neither proves cleanup after an external manual
deletion, because Notion hides relations to trashed owners.

All four daily actions expose dry run and shared invocation budgets. Repeating
the same command with the same intent continues its own unfinished work; changed
intent or unconfirmed competing writes cannot be discarded. Ready native bodies
are immediately consumable, with no projection after an ordinary Notion edit.

Complete import is
`ctl library import INPUT --library LIBRARY_ID --skill-id ID`; `--dry-run` inspects the
replacement, and `--operation ID --resume` supplies the same input to its finite
intent. Default import keeps exact originals as Notion resources without waiting
for generated text projections. Repeated `--native PATH` selects editable Markdown
with the shared native equivalence rule and exact stored frontmatter/mode. That
selection and original input remain identical on resume. A change in authored
meaning requires an explicit successor operation, not a resumed claim that the
original intent completed. Complete semantic readback precedes ready. Reimport replaces the chosen
native content, so a local copy does not automatically merge a later Notion edit.
Import preserves the physical Skill, stable retained File IDs and
unspecified enablement, default-context and authored relations. Removed Notion-owned
supporting Files and unreferenced owned resources are trashed after current content
is checked.

The common inspect/write preflight returns `CURRENT_SOURCE_MANAGEMENT_REQUIRED`
before operation allocation or mutation if an existing Source file is omitted,
reidentified, renamed, changed to native/resource, or rebound to another Source ID
or source path. It uses the already-read current directory. The same File identity,
logical path and Source binding may select a new revision, hash, size or mode only
when those values match the current Source manifest. Preserving Source files while
editing other Notion-owned files is supported by the core writer. The public import
CLI chooses resource or explicit native authority, so it rejects targets containing
any Source file, including an unchanged exported tree. Coordinated Source writes
use typed preserved bindings for other current files; preserved body bytes do not
become part of the frozen Source input or get rewritten during resume.

`ctl library source apply INPUT --library LIBRARY_ID` creates or replaces a complete current
Source declaration. `source refresh SOURCE_ID --library LIBRARY_ID` reads that declaration
from Notion and enters the same writer. Both support dry-run and explicit
same-operation resume. Regular Git content from GitHub or credential-free private
HTTP(S) origins uses the same current contract and machine authentication. Manual
policy resolves the configured ref; pinned policy retains its exact commit.
Discovery reconciles the full selected set, including additions, removals and an
empty result. Existing contributions override stable member identities; unassigned
new members receive deterministic identities. Incomplete discovery or a provider
failure never means deletion. Unsupported transformations and symlinks are refused.
The Source manifest and contributions retain the full tree. Source apply/refresh
creates the main page and updates existing supporting pages; the projection
command creates newly selected reading pages. It does not recreate an unprojected
script or test row on every refresh. Reports separate `source_files` from
`notion_pages`. Mappings retain existing File identity on rename. Explicit desired paths can replace matching
native/resource files, and dry-run reports that authority replacement. Exact
contribution exclusions preserve intentional native/resource files; other Sources
cannot be overwritten. When a removed member is wholly owned by this Source, its
Files and Skill are archived. A target retaining unrelated author content is not
silently deleted. Reapplying a saved declaration can recreate a deleted Source or
Skill. Human policy values cannot be reconstructed from upstream content and must
be preserved on surviving pages or supplied separately when rebuilding.

`source check --library LIBRARY_ID --source SOURCE_ID` observes the registered declaration
and upstream ref without publishing. `source sync` exposes the same management
operation through the CLI and `ntn-skills/management`, with an explicit Source
allowlist, one invocation budget and serial publication. It first recovers an
owned unfinished input, then returns that Source's result; a later invocation can
select a newer upstream commit. An unchanged ref does not certify target contents.
Schedulers select `changed` checks or `full` reconciliation; ordinary consumption
continues to use Notion's published exact version and its existing freshness policy.

Source publication and optional Markdown projection have separate outcomes.
Projection and full-batch progress use finite protected checkpoints. A completed
Source records its exact terminal result in the owning full batch before retiring
its local pending input, including when a `changed` call completes that input.
Later hourly publication cannot erase that batch's completed prefix. A batch
report describes each Source at its processing time, not one atomic final snapshot.
Cache timestamps never authorize completion or recovery. The [Source sync guide](source-sync.md)
defines manager and execution identity, bounded retries, result fields and caller
responsibilities.

`source takeover SOURCE_ID SOURCE_PATH --skill-id ID --file-id ID --as native|resource`
transfers exactly one selected original into Notion authority. Resource is the
default representation. Native requires supported UTF-8 Markdown and complete
semantic Notion readback under the same normalization rule as other native writes;
failure does not silently switch representation. The selected Source input and
fingerprint remain exact; after takeover, native consumption uses its current body.
`source restore-follow` takes the same exact coordinates and follows the Source's
already-selected plan. Neither action discovers a new Git HEAD. Both adjust the
current contribution, preserve all other files, and keep the selected File/page/
path identities. Restore-follow requires enabled; takeover may rescue an exact
original from a disabled but complete Source through the management reader.

`source enable|disable SOURCE_ID` changes only Source consumption eligibility.
`source remove SOURCE_ID` first enumerates this library's complete Skills and Files
metadata independently. It locates exact Source authority in Content, complete
Origin relations and declared contribution identities before requiring a complete
current Skill directory. This finds references even when Origin or Source reading
rows are absent; complete contribution membership also counts as a live reference.
Unrelated legacy rows with empty Content do not require migration for this Source
action and remain untouched. This scope check does not admit them to consumption.
Unknown nonempty Content authority, incomplete relations or pagination, orphan Files
and stale Origin links prevent a clean-removal claim. Every row claiming a selected
stable Skill identity remains in scope, and related legacy or invalid metadata still
fails current validation. Referenced files must first be explicitly taken over.
An unreferenced Source retires its owned resources and page, then the finite
operation. Its terminal state is removed; it is never temporarily republished
ready during retirement. A metadata action does not generate per-Skill writes.

Source-owned binaries retain Source authority and use the same fixed provider
original as other Source files. A generated attachment is not required for their
consumption. Source manifest resources belong to that Source and are collected
after the current manifest changes. The full effective tree, native references
and exact target scope are checked before completion.

`ctl library projection PAGE_ID --library LIBRARY_ID` reconciles the selected Source reading
rows and complete bodies on one Skill. It creates missing selected Files, updates
stale Source descriptors and archives excluded or upstream-removed Source rows,
then renders text. Notion-owned rows are never pruned by this selection. Links to
unprojected Git files use the fixed GitHub commit/path. `--dry-run` reports full
consumption count, selected/excluded paths, row changes and body changes without writes. Equal complete text is a zero-write
no-op. `--daily` replaces PAGE_ID with Source 日用 members ∪ Skill 日用 ∪ Default
Context, using current Source contributions and complete metadata pagination.
Enabled and 期望删除 are preserved and reported, including disabled daily choices.
Absent current metadata, unavailable bytes or incomplete traversal cannot become
an omitted or successful target.

Generated Source/resource reading bodies omit frontmatter only from the bound
main `SKILL.md`, `ROUTER.md` or `PROMPT.md`. It must be a leading, `---`-delimited YAML
mapping with string `name` and `description`. All keys remain in the exact original
bytes; discovery Name/Description are unchanged. Supporting files, even with
another canonical entrypoint filename, and unrecognized headers retain their
complete text. Native authoring keeps its existing stored-frontmatter contract.

At the CLI boundary, a sole `--include ''` or `--exclude ''` selects an explicit
empty array for that filter; omission keeps defaults. Empty include retains the
mandatory main and all Notion-owned files. Empty exclude removes directory
exclusions. Mixing an empty value with other patterns for the same flag is invalid.
The core receives arrays of valid nonempty globs, not an empty-string glob.

Projection uses the same finite operation kernel with a `projection: true` intent.
It leaves the real Skill ready and does not bind generated-body recovery to
ordinary consumption. The intent freezes authoritative consumption facts, Source
fingerprint and stores the effective reading policy in that same intent; disposable row allocation and rewritten links do
not change its input identity. Each actual mutation still freezes its exact request.
The input fingerprint binds the renderer revision as well. Resuming an unfinished
intent from a different renderer is rejected without semantic writes; complete or
cancel it with the original executable before upgrading. Completed bodies are compared
against the new rendering and regenerated without changing consumption identity.
Native bodies are checked without writing them. Without an explicit operation,
repeating the single-Skill or daily command resumes an existing projection only
when its target, effective policy and complete input fingerprint still match.
It does not take over content operations or retry unobserved CREATE/append writes.
Explicit recovery uses `--operation ID --resume`; omitted filters use that intent's
frozen policy, and supplied filters must match. Error recovery coordinates carry
the original policy and requested budgets rather than a conflicting new policy.
To stop that intent, `--operation ID --cancel`
reconciles only its pending action and retires the intent without executing its
remaining work or claiming complete projection. Uncertain outcomes remain pending.
There is no projection supersede mode. Daily runs execute one Skill intent at a
time and stop on the first failure with completed/remaining scope and exact recovery
coordinates. `--daily` rejects `--operation`, `--resume` and `--cancel`. All targets
share one invocation budget, with the same defaults and limit flags as import.

### Restore a trashed Skill before projection

`ctl library projection PAGE_ID --restore --library LIBRARY_ID` restores one exact current
Skill from Trash, then runs the existing automatic projection. It accepts reading
filters and budget limits. It rejects `--daily`, `--dry-run`, `--operation`,
`--resume` and `--cancel` before remote work.

The first finite intent permits only the exact owner's `in_trash: false` change.
It verifies the same physical page, stable Skill identity, ready state, main
binding and complete current Source contributions, then retires before the normal
projection starts. Files relations to a trashed owner may be hidden; the live
projection validates the complete Files inventory and native/resource content.
Human properties, including Enabled, Default Context, 日用 and 期望删除, native
bodies and resource authority remain intact. The projection reconciles reading
rows, renders missing or stale text and reads it back.
Both stages share one invocation budget; neither advances Source configuration or
discovers a new Git HEAD.

Success has `scope: "skill"`, `status: "complete"` and one projection result.
That result adds `restoration.status: "restored" | "unchanged"` and an optional
restore `operation_id`. Its overall status is `applied` when the owner was restored,
even if the generated text was already equal. Repeat the same command after an
interruption in either stage. Restore-stage recovery coordinates retain
`--restore`, its frozen reading policy and requested budgets; they do not add a
manual operation or resume flag. Once the live page and complete projection are
equal, repeating the command makes zero semantic writes.

A foreign page, duplicate live stable identity, unavailable/permanently deleted
page, unavailable original or unfinished content operation cannot become a
successful restoration. If an older projection was already pending when an
external actor trashed its owner, restoration refuses without replacing that
intent or its in-flight marker. This command restores a current Trash page; it
does not create a replacement owner or reconstruct lost human content from Git.

### First-use Source materialization

An actual explicit Pi `$` selection can request separate management for one
registered Git member and its required closure. Read-only discovery returns typed
candidates without fake physical locators. The fixed manager revalidates identity,
registration, accepted commit and Requires authorization before preparing current
consumption facts. Ordinary list/read/use/files and Default installation remain zero-write.

Preparation preserves the existing materialized set and exact legacy identities.
A same-commit manifest extension rebinds every materialized owner to the new plan
hash. Members remain lazy, native/resource authority and manual metadata remain
owned by their existing writers, and Notion reading projections are not generated.
A validated receipt invalidates local facts before ordinary SDK consumption.
See [Source materialization](source-materialization.md) for commands, bindings and
verification requirements.

### Source operation recovery

One finite parent intent freezes its action and affected Skill IDs. Declaration
actions also freeze effective configuration, Git commit and the exact physical
identities of members being retired. File authority actions freeze
the current Source selection, exact File coordinates, before/after configuration
hashes and any temporary native-body precondition. These are unfinished intent
inputs, not durable content versions.
Its mutable next-target cursor distinguishes completed, in-flight and untouched
children. Child intents use the same operation kernel, exact parent authorization
and selected input. Recovery can finish untouched later targets without reopening
completed children for new mutations. All targets are verified before Source ready;
parent/child operation records are then retired. An entirely equal invocation
does not allocate any remote intent.

Portable Members/Requires round-trip as complete current stable-ref sets. Omitted
fields preserve existing sets, [] clears, and lists replace. For a first local import,
omitted Members may be discovered from confirmed exact references; an explicit
Members set takes precedence. Inline, fenced and indented code, comments and images are excluded;
names, template placeholders and filename similarity cannot establish a target.
Active prose links remain candidates. `ctl library members-plan` can use explicitly
declared path-to-identity bindings and generate a portable copy with confirmed relative links normalized.
It reports unresolved references and refuses an unimportable output. It does not
infer Requires or continuously reconcile existing relationships. Prompt relations
are invalid. The writer checks same-library single-property schema, complete pagination and unique
enabled ready targets before mutation. Changed sets are limited to 100 targets;
larger unchanged sets are retained. Changed Requires checks its reachable metadata
closure for cycles and rechecks it before ready, including an unfinished resume.
Relation mutations share the same finite current intent and frozen physical IDs.

Import has one default budget of 1000 HTTP attempts, 512 MiB payload bytes and
600000 ms, including initial library lookup and all remaining network work.
--max-requests, --max-bytes and --timeout in ms can choose positive limits. Nested
writers share the allowance, exhaustion stops new dispatch, and a fresh explicit
resume gets a fresh budget. Actual response bytes may overshoot a byte limit at
the boundary of an already admitted response; the result reports that cost.
Source uses that same budget for its Notion and managed HTTP work. Git subprocess
acquisition shares the deadline and has file bounds and object-byte metrics; its
internal HTTP count and wire bytes are not measured by those request/byte limits.

The writer opens an operation only when an actual change is needed. A complete
no-op performs zero semantic remote writes. One mutable action marker supports
interruption without a permanent ACK log. Completed state becomes ready before
the operation is retired. Unknown CREATE or append is never repeated from absence;
an observed partial append is not automatically replayed.

After the original dispatches have terminal evidence,
`--operation NEW --supersede OLD` explicitly replaces the goal with a complete new
input. Stopping the old process or observing a desired value is not terminal
evidence for an unknown PATCH. The Source checks every unfinished child before
changing its parent record. The local pending row and the same
physical Operation Record retain one finite predecessor while their pointers
change; ordinary pending updates still cannot change intent identity. Product
mutations wait until the handoff is coherent. Source successors remain within
the original action kind and parent authorization; a single-file action cannot
discard an unfinished multi-target declaration. Complete verification precedes
ready and deletion of the handoff. A bare abandon does not clear Operation and
pretend partial content is complete.

The local owner lock excludes cooperating writers sharing that Store. It cannot
cancel an already dispatched request or fence another machine. Configured Source
clients route publication through one designated manager and canonical Store.
Unknown writes keep the original intent blocked; they are not replayed or
superseded from a timeout, process death or a merely equal GET. Exact ACKs and
operation-specific unique witnesses settle dispatch separately from final
content verification. Missing original pending state and legacy pending protocol
versions fail closed. Visible duplicate identities and changed bindings also
fail closed. No distributed-lock guarantee is inferred from a local lock.

`ctl library operation OWNER_ID --kind skill|source --library LIBRARY_ID` reads the exact
current intent, local phase, remote Record, owner observation and in-flight action
without mutations. `status: not_found` with `operation: null` says only that no
intent was observed; it does not prove the owner is ready or retired. If a parent
successor has not yet taken over its predecessor's pending child, another new
successor is refused before parent writes. It must first resume that current
handoff. This check probes at most the previous cursor's one child, not an ancestor
history or one operation query per member.

Old top-level create/apply/write/replace/adopt, sync, archive, graph-release, repair and
migration command families are not active authoring routes. Source actions use
the current coordinator; general cross-object governance still needs implementation.
Removing a command does not prove that every old module, export or guide is gone.

A daily acceptance scope is the user-selected set: Source 日用 current members ∪
Skill 日用 ∪ Default Context. Discover actual upstream membership to repair broken
Origin relations and recalculate the set when upstream changes. 日用 does not imply
Default Context.

Verify complete paths, bytes, modes, relationships, preserved user policy,
upstream removals and same-version zero writes through the public routes. Use a
matching CLI/SDK/Broker installation for host delivery. Reading-page acceptance
also requires full main and selected supporting text in Notion, complete readback
and a zero-write repeat of the public projection command. Code availability does
not prove that a live batch has been projected. Report unselected data, non-text
presentation and unrelated governance separately.

Run only the applicable checks in the existing current-convergence entry. Current
schema/index, native tree, exact resource, Source, acquisition and complete-import
tests establish their controlled boundaries. They do not certify live table cleanup,
every authoring operation, an installed package or real Pi delivery. The old
resource-lifecycle and ACK recovery models and their dedicated recipes are retired.
The retained models prove only their [declared finite properties](https://github.com/yoyooyooo/notion-skills-cli/blob/next/docs/formal-verification-maintenance.md);
current writer safety also requires the existing implementation and real HTTP tests.
