import { Effect, Schema } from "effect"
import { authScope, freshCatalogForRead, selectedLibraryId } from "./catalog.ts"
import { fail, listSchema, property, SkillsError, type SharedSkillRecord } from "./model.ts"
import { Notion } from "./notion.ts"
import { withSharedGraphReads } from "./shared-graph-read-context.ts"
import { relationIds } from "./shared-current-relations.ts"
import {
  queryCurrentFilesForSkills,
  queryCurrentSkillIndex,
  type CurrentFileBinding,
  type CurrentSkillIndex,
} from "./shared-current-index.ts"
import {
  currentSourceProperty,
  currentSourceText,
  parseCurrentSourceIdentity,
  parseCurrentSourceManagement,
  type CurrentSourceManagement,
} from "./shared-current-source-management.ts"
import { currentSharedSourceRevision } from "./shared-current-source.ts"
import type { SharedLibrary } from "./shared-library-model.ts"
import { canonicalSharedJson } from "./shared-records.ts"
import { sha256 } from "./store.ts"

export type DistributionObservationOptions = {
  readonly library?: string
  /** Explicit remote roots also need complete targets even when Default is false. */
  readonly roots?: readonly string[]
}

const denied = (code: string) => ["ACCESS_DENIED", "AUTH_REQUIRED", "NOT_FOUND"].includes(code)
const checked = <A>(read: () => A) =>
  Effect.try({
    try: read,
    catch: (error) =>
      error instanceof SkillsError
        ? error
        : fail("DISTRIBUTION_OBSERVATION_INVALID", "The current distribution metadata is invalid."),
  })
const sorted = (values: Iterable<string>) => [...new Set(values)].sort()

/** Contributions are authority; Origin and projected Files cannot establish the
 * complete Source set. Batch candidate discovery, then check exact stable IDs. */
function observeSources(
  library: SharedLibrary,
  skills: readonly string[],
  sourceIds: readonly string[],
) {
  return Effect.gen(function* () {
    const api = yield* Notion
    const contributionId = yield* checked(() => currentSourceProperty(library, "Contributions"))
    const sourceId = yield* checked(() => currentSourceProperty(library, "Source ID"))
    const selectedSkills = new Set(skills),
      selectedSources = new Set(sourceIds)
    const filters = [
      ...sorted(skills).map((skill) => ({
        property: contributionId,
        rich_text: { contains: skill },
      })),
      ...sorted(sourceIds).map((id) => ({ property: sourceId, rich_text: { equals: id } })),
    ]
    const sources = new Map<string, CurrentSourceManagement>(),
      physical = new Map<string, string>()
    for (let offset = 0; offset < filters.length; offset += 80) {
      const batch = filters.slice(offset, offset + 80),
        cursors = new Set<string>(),
        pages = new Set<string>()
      let cursor: string | undefined
      for (;;) {
        const raw = yield* api.request(
          `v1/data_sources/${library.sources.data_source_id}/query`,
          {
            page_size: 100,
            filter: batch.length === 1 ? batch[0] : { or: batch },
            ...(cursor === undefined ? {} : { start_cursor: cursor }),
          },
          { method: "POST" },
        )
        const result = yield* checked(() => {
          if (
            property(raw).object !== "list" ||
            (property(raw).request_status !== undefined &&
              property(property(raw).request_status).type !== "complete")
          )
            throw fail(
              "DISTRIBUTION_OBSERVATION_INCOMPLETE",
              "The Source candidate query is incomplete.",
            )
          const result = Schema.decodeUnknownSync(listSchema(Schema.Unknown))(raw)
          if (
            result.has_more
              ? !result.next_cursor || cursors.has(result.next_cursor)
              : result.next_cursor !== null
          )
            throw fail(
              "DISTRIBUTION_OBSERVATION_INCOMPLETE",
              "Source candidate pagination did not finish or advance.",
            )
          return result
        })
        for (const rawPage of result.results) {
          const candidate = yield* checked(() => {
            const identity = parseCurrentSourceIdentity(library, rawPage)
            if (pages.has(identity.page_id))
              throw fail("CURRENT_SOURCE_DUPLICATE", "Source enumeration repeated a physical page.")
            pages.add(identity.page_id)
            const contributions = Schema.decodeUnknownSync(Schema.Array(Schema.Unknown))(
              JSON.parse(currentSourceText(library, rawPage, "Contributions")),
            )
            if (
              !selectedSources.has(identity.source_id) &&
              !contributions.some((entry) => {
                const skill = property(entry).skill_id
                return typeof skill === "string" && selectedSkills.has(skill)
              })
            )
              return undefined
            return parseCurrentSourceManagement(library, rawPage)
          })
          if (candidate === undefined) continue
          const id = candidate.declaration.definition.source_id
          if ((yield* currentSharedSourceRevision(candidate.content)) !== candidate.revision)
            return yield* Effect.fail(
              fail(
                "SHARED_SOURCE_CONFLICT",
                "The observed Source descriptor and revision disagree.",
                { source_id: id },
              ),
            )
          const previous = sources.get(id),
            owner = physical.get(candidate.page_id)
          if (
            (previous !== undefined &&
              canonicalSharedJson(previous) !== canonicalSharedJson(candidate)) ||
            (owner !== undefined && owner !== id)
          )
            return yield* Effect.fail(
              fail(
                "CURRENT_SOURCE_CONFLICT",
                "Source identity or metadata changed across the complete observation.",
                { source_id: id },
              ),
            )
          sources.set(id, candidate)
          physical.set(candidate.page_id, id)
        }
        if (!result.has_more) break
        cursor = result.next_cursor ?? undefined
        if (cursor !== undefined) cursors.add(cursor)
      }
    }
    return sources
  })
}

function fileSpec(file: CurrentFileBinding) {
  return {
    file_id: file.file_id,
    page_id: file.page_id,
    path: file.path,
    content: file.content,
    ...(file.content.kind === "native" ? { last_edited_time: file.last_edited_time } : {}),
  }
}

/** One metadata-only remote observation for the full management directory and
 * exact Default/explicit roots plus Requires. It never reads bodies, acquires
 * provider files, creates projections, or adds an independent observation cache. */
export function observeDistributionTargets(options: DistributionObservationOptions = {}) {
  return Effect.gen(function* () {
    const library_id = yield* selectedLibraryId(options.library)
    const scope = yield* authScope.pipe(
      Effect.mapError((error) =>
        fail(error.code, error.message, { ...property(error.details), library_id }),
      ),
    )
    const blocked = (codes: readonly string[]) => ({
      scope,
      library_id,
      complete: false,
      scopeBlocked: true,
      targets: [] as { record: SharedSkillRecord; target: string }[],
      denied_ids: [] as string[],
      observed_at: null,
      errors: sorted(codes),
    })
    const result = yield* withSharedGraphReads(
      Effect.gen(function* () {
        const observed = yield* freshCatalogForRead({ library: library_id })
        const catalog = observed.catalog
        if (catalog.scope !== scope || catalog.library_id !== library_id)
          return yield* Effect.fail(
            fail(
              "DISTRIBUTION_OBSERVATION_CONFLICT",
              "The directory changed its authenticated Library binding.",
            ),
          )
        if (!catalog.coverage.exhaustive || catalog.coverage.failed_sources.length > 0) {
          const codes = catalog.coverage.failed_sources.map((failure) => failure.code)
          if (codes.some(denied)) return blocked(codes)
          return yield* Effect.fail(
            fail(
              "DISTRIBUTION_OBSERVATION_INCOMPLETE",
              "The complete Library directory is unavailable.",
              { library_id, codes },
            ),
          )
        }
        const observation = observed.sharedSkills.values().next().value
        if (
          observation === undefined ||
          observed.sharedSkills.size !== 1 ||
          observation.library.library_id !== library_id
        )
          return yield* Effect.fail(
            fail(
              "DISTRIBUTION_OBSERVATION_INCOMPLETE",
              "The selected Library has no unique complete metadata inventory.",
            ),
          )
        const library = observation.library
        const records = new Map<string, SharedSkillRecord>(),
          byPage = new Map<string, SharedSkillRecord>()
        for (const record of observed.exactSharedRecords.values()) {
          if (
            record.locator.type !== "shared_skill" ||
            record.locator.library_id !== library_id ||
            typeof record.enabled !== "boolean"
          )
            return yield* Effect.fail(
              fail("DISTRIBUTION_OBSERVATION_CONFLICT", "The directory contains a foreign target."),
            )
          const selected: SharedSkillRecord = {
            ...record,
            locator: record.locator,
            enabled: record.enabled,
          }
          records.set(selected.id, selected)
          byPage.set(selected.locator.page_id, selected)
        }
        const rawPages = new Map(
          observation.inventory.pages.map((row) => [String(property(row).id), row]),
        )
        const roots = sorted(
          [...records.values()]
            .filter(
              (record) => record.enabled && record.default_context && record.kind !== "prompt",
            )
            .map((record) => record.id)
            .concat(options.roots ?? []),
        )
        const exact = new Set<string>(),
          requires = new Map<string, readonly string[]>(),
          members = new Map<string, readonly string[]>()
        const queue = [...roots]
        while (queue.length > 0) {
          const id = queue.shift()
          if (id === undefined || exact.has(id)) continue
          const record = records.get(id)
          if (record === undefined)
            return yield* Effect.fail(
              fail(
                "SKILL_NOT_FOUND",
                "An explicit distribution root is absent from this Library.",
                { library_id, id },
              ),
            )
          exact.add(id)
          const raw = rawPages.get(record.locator.page_id)
          if (raw === undefined)
            return yield* Effect.fail(
              fail(
                "DISTRIBUTION_OBSERVATION_INCOMPLETE",
                "An exact target is absent from the complete inventory.",
              ),
            )
          const requiredPages =
            record.kind === "prompt" ? [] : yield* relationIds(library, raw, "Requires")
          const memberPages =
            record.kind === "prompt" ? [] : yield* relationIds(library, raw, "Members")
          requires.set(id, sorted(requiredPages))
          members.set(id, sorted(memberPages))
          for (const page of requiredPages) {
            const child = byPage.get(page)
            if (
              child !== undefined &&
              child.enabled &&
              child.kind === "skill" &&
              !exact.has(child.id)
            )
              queue.push(child.id)
          }
        }
        const owners = sorted(
          [...exact]
            .map((id) => records.get(id)?.locator.page_id)
            .filter((id): id is string => id !== undefined),
        )
        const files =
          owners.length === 0
            ? new Map<string, readonly CurrentFileBinding[]>()
            : yield* queryCurrentFilesForSkills({
                dataSourceId: library.files.data_source_id,
                skillPageIds: owners,
                propertyIds: library.files.property_ids,
              })
        const indexes = new Map<string, CurrentSkillIndex>()
        for (const id of exact) {
          const record = records.get(id)
          if (record === undefined)
            return yield* Effect.fail(
              fail("DISTRIBUTION_OBSERVATION_CONFLICT", "An exact record disappeared."),
            )
          indexes.set(
            id,
            yield* queryCurrentSkillIndex(
              library,
              record.locator.page_id,
              rawPages.get(record.locator.page_id),
              files.get(record.locator.page_id),
            ),
          )
        }
        const sourceIds = sorted(
          [...indexes.values()].flatMap((index) =>
            [index.main, ...index.files].flatMap((file) =>
              file.content.kind === "source" ? [file.content.source_id] : [],
            ),
          ),
        )
        const sources = yield* observeSources(
          library,
          [...indexes.values()].map((index) => index.skill_id),
          sourceIds,
        )
        const specs = new Map<string, unknown>(),
          deniedIds = new Set<string>()
        const relationSpec = (pages: readonly string[]) =>
          pages.map((page) => ({ page_id: page, record: byPage.get(page) ?? null }))
        for (const record of records.values()) {
          if (!record.enabled) deniedIds.add(record.id)
          const index = indexes.get(record.id)
          if (index === undefined) {
            specs.set(record.id, { kind: "metadata", record })
            continue
          }
          const selected = [...sources.values()].filter(
            (source) =>
              source.declaration.contributions.some((entry) => entry.skill_id === index.skill_id) ||
              [index.main, ...index.files].some(
                (file) =>
                  file.content.kind === "source" &&
                  file.content.source_id === source.declaration.definition.source_id,
              ),
          )
          const selectedIds = new Set(
            selected.map((source) => source.declaration.definition.source_id),
          )
          const missingSource = [index.main, ...index.files].some(
            (file) => file.content.kind === "source" && !selectedIds.has(file.content.source_id),
          )
          if (missingSource || selected.some((source) => !source.declaration.definition.enabled))
            deniedIds.add(record.id)
          const requiredPages = requires.get(record.id) ?? []
          if (
            requiredPages.some((page) => {
              const child = byPage.get(page)
              return child === undefined || !child.enabled || child.kind !== "skill"
            })
          )
            deniedIds.add(record.id)
          specs.set(record.id, {
            kind: "exact",
            record,
            state: index.state,
            files: [index.main, ...index.files]
              .map(fileSpec)
              .sort((a, b) => a.path.localeCompare(b.path)),
            requires: relationSpec(requiredPages),
            members: relationSpec(members.get(record.id) ?? []),
            sources: selected
              .map((source) => ({
                source_id: source.declaration.definition.source_id,
                page_id: source.page_id,
                enabled: source.declaration.definition.enabled,
                state: source.state,
                revision: source.revision,
                content: source.content,
                contributions: source.declaration.contributions.filter(
                  (entry) => entry.skill_id === index.skill_id,
                ),
              }))
              .sort((a, b) => a.source_id.localeCompare(b.source_id)),
          })
        }
        const targets: { record: SharedSkillRecord; target: string }[] = []
        for (const record of records.values()) {
          const closure = new Set<string>(),
            pending = [record.id]
          while (pending.length > 0) {
            const id = pending.pop()
            if (id === undefined || closure.has(id)) continue
            closure.add(id)
            for (const page of requires.get(id) ?? []) {
              const child = byPage.get(page)
              if (child !== undefined) pending.push(child.id)
            }
          }
          if ([...closure].some((id) => deniedIds.has(id))) deniedIds.add(record.id)
          targets.push({
            record,
            target: yield* sha256(
              canonicalSharedJson(sorted(closure).map((id) => ({ id, spec: specs.get(id) }))),
            ),
          })
        }
        return {
          scope,
          library_id,
          complete: true,
          scopeBlocked: false,
          targets,
          denied_ids: sorted(deniedIds),
          observed_at: catalog.fetched_at,
          errors: [] as string[],
        }
      }),
      {
        scope,
        currentRoots: options.roots ?? [],
        purpose: "inspect",
        maxNodes: 10000,
        maxDepth: 10000,
      },
    ).pipe(Effect.result)
    if (result._tag === "Failure") {
      if (denied(result.failure.code)) return blocked([result.failure.code])
      return yield* Effect.fail(result.failure)
    }
    return result.success
  })
}
