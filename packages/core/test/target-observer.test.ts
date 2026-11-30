import { afterAll, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { trashPath } from "../src/local-locks.ts"
import { fail, property } from "../src/model.ts"
import { Notion } from "../src/notion.ts"
import { skillIdentity } from "../src/shared-content.ts"
import { prepareCurrentSkillWrite, writeCurrentSkill } from "../src/shared-current-write.ts"
import { prepareCurrentSharedSourceContent } from "../src/shared-current-source.ts"
import { currentSourceWriteProperties } from "../src/shared-current-source-management.ts"
import { sourceRich } from "../src/shared-source-definitions.ts"
import { observeDistributionTargets } from "../src/target-observer.ts"
import { currentWriteFixture, library, testBytes } from "./shared-current-write-fixture.ts"

const parent = mkdtempSync(join(tmpdir(), "ntn-target-observer-"))
afterAll(async () => {
  if (process.platform === "darwin") await Effect.runPromise(trashPath(parent))
})
const identity = (id: string) => skillIdentity(library.library_id, id)
type Fixture = ReturnType<typeof currentWriteFixture>

async function seed(f: Fixture, id: string, selected: boolean, enabled = true) {
  const plan = await f.run(
    prepareCurrentSkillWrite({
      skill_id: id,
      kind: "skill",
      name: id,
      description: "Distribution target observation",
      default_context: selected,
      enabled,
      files: [
        { path: "SKILL.md", bytes: testBytes("# Main\n"), authority: { kind: "native" } },
        { path: "notes.md", bytes: testBytes("# Supporting\n"), authority: { kind: "native" } },
      ],
    }),
  )
  return f.run(writeCurrentSkill(library, { plan, operation_id: `seed-${id}` }))
}

function relation(
  f: Fixture,
  owner: string,
  field: "Requires" | "Members",
  pages: readonly string[],
) {
  const row = f.pages.get(owner),
    propertyId = library.skills.property_ids[field]
  if (row === undefined || propertyId === undefined)
    throw new Error("The relation owner must exist.")
  property(row.properties)[propertyId] = {
    ...property(property(row.properties)[propertyId]),
    relation: pages.map((id) => ({ id })),
    has_more: false,
  }
}
const observe = (f: Fixture, roots?: readonly string[]) =>
  f.run(observeDistributionTargets({ library: library.library_id, roots }))
const target = (result: Awaited<ReturnType<typeof observe>>, id: string) => {
  const found = result.targets.find((entry) => entry.record.id === identity(id))
  if (found === undefined) throw new Error(`Missing ${id} target.`)
  return found.target
}
const assertNoBodiesOrWrites = (f: Fixture) => {
  expect(f.mutations()).toEqual([])
  expect(f.downloads).toEqual([])
  expect(
    f.calls.some(
      (call) =>
        call.path.includes("/markdown") ||
        (call.path.startsWith("v1/blocks/") &&
          call.path.split("?")[0] !== `v1/blocks/${library.library_id}/children`),
    ),
  ).toBe(false)
}

test("distribution targets retain the full directory and hash exact Default/Requires metadata without reading bodies", async () => {
  const f = currentWriteFixture(parent)
  const root = await seed(f, "observer-root", true)
  const dependency = await seed(f, "observer-dependency", false)
  const spare = await seed(f, "observer-spare", false)
  await seed(f, "observer-disabled", false, false)
  relation(f, root.page_id, "Requires", [dependency.page_id])
  f.clearCalls()
  const first = await observe(f)
  expect(first).toMatchObject({
    library_id: library.library_id,
    complete: true,
    scopeBlocked: false,
  })
  expect(first.targets).toHaveLength(4)
  expect(first.denied_ids).toEqual([identity("observer-disabled")])
  expect(
    f.calls.filter((call) =>
      call.path.startsWith(`v1/data_sources/${library.skills.data_source_id}/query`),
    ),
  ).toHaveLength(1)
  const fileQuery = f.calls.filter((call) =>
    call.path.startsWith(`v1/data_sources/${library.files.data_source_id}/query`),
  )
  expect(fileQuery).toHaveLength(1)
  expect(JSON.stringify(fileQuery[0]?.body)).toContain(dependency.page_id)
  expect(JSON.stringify(fileQuery[0]?.body)).not.toContain(spare.page_id)
  assertNoBodiesOrWrites(f)
  const second = await observe(f)
  expect(second.targets).toEqual(first.targets)
  const dependencyRow = f.pages.get(dependency.page_id)
  if (dependencyRow === undefined) throw new Error("The Required native owner must exist.")
  dependencyRow.last_edited_time = "2026-12-01T00:00:00.000Z"
  const changedDependency = await observe(f)
  expect(target(changedDependency, "observer-root")).not.toBe(target(first, "observer-root"))
  expect(target(changedDependency, "observer-dependency")).not.toBe(
    target(first, "observer-dependency"),
  )
  expect(target(changedDependency, "observer-spare")).toBe(target(first, "observer-spare"))
  const supporting = f.table("files").find((row) => {
    const owners = property(property(row.properties)[library.files.property_ids.Skill!]).relation
    return Array.isArray(owners) && owners.some((owner) => property(owner).id === root.page_id)
  })
  if (supporting === undefined) throw new Error("The Default supporting native page must exist.")
  supporting.last_edited_time = "2026-12-02T00:00:00.000Z"
  const changedFile = await observe(f)
  expect(target(changedFile, "observer-root")).not.toBe(target(changedDependency, "observer-root"))
  expect(target(changedFile, "observer-dependency")).toBe(
    target(changedDependency, "observer-dependency"),
  )
  const explicit = await observe(f, [identity("observer-spare")])
  expect(target(explicit, "observer-spare")).not.toBe(target(changedFile, "observer-spare"))
  assertNoBodiesOrWrites(f)
})

test("Required rejection revokes its default root while Default=false alone preserves the Required role", async () => {
  const f = currentWriteFixture(parent)
  const root = await seed(f, "required-root", true)
  const dependency = await seed(f, "required-child", false)
  relation(f, root.page_id, "Requires", [dependency.page_id])
  expect((await observe(f)).denied_ids).toEqual([])
  const row = f.pages.get(dependency.page_id)
  if (row === undefined) throw new Error("The Required owner must exist.")
  property(property(row.properties)[library.skills.property_ids.Enabled!]).checkbox = false
  const disabled = await observe(f)
  expect(disabled.denied_ids).toEqual(
    [identity("required-child"), identity("required-root")].sort(),
  )
  row.in_trash = true
  const removed = await observe(f)
  expect(removed.denied_ids).toContain(identity("required-root"))
  expect(removed.targets.some((entry) => entry.record.id === identity("required-child"))).toBe(
    false,
  )
})

test("Source contributions without Origin or projected Files still invalidate the complete Default target", async () => {
  const f = currentWriteFixture(parent)
  const root = await seed(f, "source-observer-root", true)
  const initial = await observe(f)
  const declaration = {
    version: 1 as const,
    definition: {
      version: 1 as const,
      source_id: "unprojected-source",
      name: "Unprojected source",
      description: "Complete Source manifest",
      enabled: true,
      policy: "pinned" as const,
      adapter: {
        type: "git" as const,
        url: "https://github.com/example/observer",
        ref: "a".repeat(40),
      },
      selection: { roots: ["member"], include: [], exclude: [], mapping: {} },
      options: {},
    },
    contributions: [
      {
        member_key: "member",
        skill_id: "source-observer-root",
        mount_path: "vendor",
        mapping: {},
        exclude: [],
      },
    ],
  }
  const sourceContent = (body: string) => {
    const bytes = testBytes(body)
    return f.run(
      prepareCurrentSharedSourceContent({
        version: 1,
        kind: "composition",
        base: {
          kind: "git",
          source: {
            url: "https://github.com/example/observer",
            commit: "a".repeat(40),
            tree: "b".repeat(40),
            root: "",
            files: [
              {
                path: "member/extra.md",
                source_path: "member/extra.md",
                git_oid: createHash("sha1")
                  .update(`blob ${bytes.length}\0`)
                  .update(bytes)
                  .digest("hex"),
                sha256: createHash("sha256").update(bytes).digest("hex"),
                bytes: bytes.length,
                mode: "100644",
              },
            ],
          },
        },
        mounts: [],
      }),
    )
  }
  const firstContent = await sourceContent("# First source bytes\n")
  const raw = await f.run(
    Effect.flatMap(Notion, (api) =>
      api.request(
        "v1/pages",
        {
          parent: { type: "data_source_id", data_source_id: library.sources.data_source_id },
          properties: {
            ...currentSourceWriteProperties(library, {
              declaration,
              content: firstContent.content,
              revision: firstContent.revision,
            }),
            [library.sources.property_ids.Status!]: { select: { name: "ready" } },
            [library.sources.property_ids.Operation!]: { rich_text: [] },
          },
        },
        { method: "POST" },
      ),
    ),
  )
  const source = f.pages.get(String(property(raw).id))
  if (source === undefined) throw new Error("The Source owner must exist.")
  f.clearCalls()
  const added = await observe(f)
  expect(target(added, "source-observer-root")).not.toBe(target(initial, "source-observer-root"))
  expect(
    f.calls.filter((call) =>
      call.path.startsWith(`v1/data_sources/${library.sources.data_source_id}/query`),
    ),
  ).toHaveLength(1)
  expect(
    f.table("files").filter((row) => JSON.stringify(row.properties).includes(root.page_id)),
  ).toHaveLength(1)
  const secondContent = await sourceContent("# Changed unprojected source bytes\n")
  const content = property(property(source.properties)[library.sources.property_ids.Content!])
  content.rich_text = sourceRich(JSON.stringify(secondContent.content))
  property(property(source.properties)[library.sources.property_ids["Last Revision"]!]).rich_text =
    sourceRich(secondContent.revision)
  const changed = await observe(f)
  expect(target(changed, "source-observer-root")).not.toBe(target(added, "source-observer-root"))
  property(property(source.properties)[library.sources.property_ids.Enabled!]).checkbox = false
  expect((await observe(f)).denied_ids).toContain(identity("source-observer-root"))
  assertNoBodiesOrWrites(f)
})

test("known Library rejection blocks the scope, while network uncertainty does not publish a replacement observation", async () => {
  const f = currentWriteFixture(parent)
  await seed(f, "blocked-root", true)
  f.json.set("config.json", {
    sources: [
      {
        alias: "daily",
        database_id: library.skills.database_id,
        data_source_ids: [library.skills.data_source_id],
        title: "Daily",
        shared_library: library,
      },
    ],
  })
  const runWith = (code: string) =>
    f.run(
      Effect.gen(function* () {
        const api = yield* Notion
        return yield* observeDistributionTargets({ library: "daily" }).pipe(
          Effect.provideService(Notion, {
            ...api,
            request: (path, body, options) =>
              path.startsWith(`v1/data_sources/${library.skills.data_source_id}/query`)
                ? Effect.fail(fail(code, "Controlled observation failure."))
                : api.request(path, body, options),
          }),
        )
      }),
    )
  for (const code of ["ACCESS_DENIED", "AUTH_REQUIRED", "NOT_FOUND"])
    expect(await runWith(code)).toMatchObject({
      library_id: library.library_id,
      complete: false,
      scopeBlocked: true,
      targets: [],
      errors: [code],
    })
  await expect(runWith("NETWORK_ERROR")).rejects.toMatchObject({
    code: "DISTRIBUTION_OBSERVATION_INCOMPLETE",
  })
})
