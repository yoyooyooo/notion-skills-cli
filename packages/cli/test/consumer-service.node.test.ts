import {
  mkdtemp,
  realpath,
  readFile,
  readlink,
  readdir,
  mkdir,
  stat,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { createHash, randomUUID } from "node:crypto"
import { property } from "../../core/src/model.ts"
import { fileRef } from "../../core/src/ref.ts"
import { skillIdentity } from "../../core/src/shared-content.ts"
import { nativeGraphFixture } from "../../core/test/graph-prepare-live-fixture.ts"
import { librarySchemaResponse } from "../../core/test/library-schema-fixture.ts"
import { currentLibrary, currentSnapshotFixture } from "../../core/test/shared-current-fixture.ts"
import * as sdk from "../src/sdk.ts"

const { startSdkSourceFixture } = await import(
  new URL("../../../scripts/sdk-source-fixture.mjs", import.meta.url).href
)
const lazyPath = "scripts/read-only.sh"
const lazyBytes = new TextEncoder().encode("#!/bin/sh\nprintf 'service-owned immutable bytes\\n'\n")
const lazyHash = createHash("sha256").update(lazyBytes).digest("hex")
async function sample(defaultContext = true, concurrency = 2, lazy = false) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "ntn-service-"))
  const current = lazy ? currentSnapshotFixture({ fileCount: 1 }) : undefined
  if (current) await current.resource(0, lazyPath, lazyBytes, "100755")
  const f = current
      ? {
          descriptor: currentLibrary,
          pages: [current.main],
          files: current.files,
          bodies: current.bodies,
        }
      : nativeGraphFixture({ width: 1, filesPerSkill: 1 }),
    library = f.descriptor
  property(property(f.pages[0]).properties)[current ? "Default Context" : "default"] = {
    id: "default",
    type: "checkbox",
    checkbox: defaultContext,
  }
  const source = await startSdkSourceFixture(
    {
      notion: {
        library,
        main: structuredClone(f.pages[0]),
        skills: structuredClone(f.pages),
        files: structuredClone(f.files),
        records: current ? structuredClone([...current.records.values()]) : [],
        sources: [],
        bodies: Object.fromEntries(f.bodies),
        root: librarySchemaResponse("v1/pages/" + library.library_id, library),
        root_children: property(
          librarySchemaResponse("v1/blocks/" + library.library_id + "/children", library),
        ).results,
        databases: (["skills", "files", "records", "sources"] as const).map((role) =>
          librarySchemaResponse("v1/databases/" + library[role].database_id, library),
        ),
        data_sources: (["skills", "files", "records", "sources"] as const).map((role) =>
          librarySchemaResponse("v1/data_sources/" + library[role].data_source_id, library),
        ),
      },
    },
    join(root, "requests.jsonl"),
  )
  const env = {
    PATH: process.env.PATH,
    NOTION_API_TOKEN: "service-fixture-token",
    NOTION_API_BASE_URL: source.origin,
    NTN_SKILLS_HOME: join(root, "state"),
    NTN_SKILLS_CONFIG_HOME: join(root, "config"),
    NTN_SKILLS_CACHE_HOME: join(root, "cache"),
    NTN_SKILLS_SCHEDULER_ROOT: join(root, "scheduler"),
    NTN_SKILLS_NOTION_INTERVAL_MS: "100",
  }
  const options = { env, library: library.library_id, metrics: true }
  await mkdir(env.NTN_SKILLS_CONFIG_HOME, { recursive: true })
  await writeFile(
    join(env.NTN_SKILLS_CONFIG_HOME, "consumer-service.json"),
    JSON.stringify({
      version: 1,
      libraries: [],
      observe_interval_ms: 300000,
      preparation_concurrency: concurrency,
    }),
    { mode: 0o600 },
  )
  const service = await source.startConsumer(env)
  const target = fileRef(skillIdentity(library.library_id, lazy ? "demo" : "a"), "SKILL.md")
  return { root, f, source, options, library, service, target }
}
const ready = (value: sdk.ConsumeResult) => {
  expect(value.status, JSON.stringify(value)).toBe("ready")
  if (value.status !== "ready") throw new Error("Preparation was not ready")
  return value
}

test("one service installs complete Defaults, keeps zero-change storage stable and survives offline consumption", async () => {
  const c = await sample()
  try {
    const sync = property(await sdk.serviceSync({ library: c.library.library_id }, c.options))
    expect(sync.results, JSON.stringify(sync)).toBeDefined()
    const view = await sdk.readLocalView(c.options)
    expect(view.entries).toHaveLength(1)
    const entry = view.entries[0]!
    expect(entry.requires).toHaveLength(1)
    expect(await readFile(entry.local.entry_path, "utf8")).toContain("# a instruction")
    expect(await readFile(join(entry.local.directory, "references/0.md"), "utf8")).toContain(
      "Resource a 0",
    )
    const links = await readdir(view.projection_root)
    expect(links).toHaveLength(1)
    expect(await readlink(join(view.projection_root, links[0]!))).toBe(entry.local.directory)
    const packages = await readdir(join(c.options.env.NTN_SKILLS_HOME, "packages"))
    const beforeBodies = c.source.requests.filter((row: { path: string }) =>
      row.path.endsWith("/markdown"),
    ).length
    await sdk.serviceSync({ library: c.library.library_id }, c.options)
    expect((await sdk.readLocalView(c.options)).revision).toBe(view.revision)
    expect(await readdir(join(c.options.env.NTN_SKILLS_HOME, "packages"))).toEqual(packages)
    expect(
      c.source.requests.filter((row: { path: string }) => row.path.endsWith("/markdown")),
    ).toHaveLength(beforeBodies)
    const status = property(await sdk.serviceStatus(c.options))
    expect(property(status.totals).total_requests).toBe(c.source.requests.length)
    await c.service.close()
    const beforeOffline = c.source.requests.length
    const result = ready(
      await sdk.consumeInstalled(
        {
          library: c.library.library_id,
          artifact_ids: [entry.local.artifact_id],
          requires: entry.requires.map((item) => item.local.artifact_id),
        },
        c.options,
      ),
    )
    expect(result.preparation.nodes.filter((node) => node.state === "prepared")).toHaveLength(2)
    const supporting = result.entries[0]!.manifest.files.find(
      (file) => file.path === "references/0.md",
    )!
    const resource = await sdk.readSkill(
      fileRef(result.entries[0]!.id, supporting.path, result.entries[0]!.manifest.snapshot_id),
      { ...c.options, local: true },
    )
    expect(resource.local.directory).toBe(result.entries[0]!.local.directory)
    const reports: unknown[] = []
    const fixedResources = await sdk.readResources(
      {
        version: sdk.RESOURCE_READ_CONTRACT_VERSION,
        refs: [
          fileRef(result.entries[0]!.id, supporting.path, result.entries[0]!.manifest.snapshot_id),
        ],
      },
      { ...c.options, onRequestMetrics: (metrics) => reports.push(metrics) },
    )
    expect(fixedResources.status).toBe("ready")
    expect(reports).toHaveLength(1)
    expect(property(reports[0]).total_requests).toBe(0)
    await sdk.listSkill(result.entries[0]!.manifest.snapshot_id, c.options)
    const fixedEntry = fileRef(
      result.entries[0]!.id,
      result.entries[0]!.manifest.entrypoint,
      result.entries[0]!.manifest.snapshot_id,
    )
    const fixedResource = fileRef(
      result.entries[0]!.id,
      supporting.path,
      result.entries[0]!.manifest.snapshot_id,
    )
    const resolutionReports: unknown[] = []
    for (const offline of [undefined, true]) {
      const options = {
        ...c.options,
        offline,
        onRequestMetrics: (metrics: unknown) => resolutionReports.push(metrics),
      }
      expect(
        await sdk.resolveReference(supporting.path, { ...options, from: fixedEntry }),
      ).toMatchObject({
        version: 1,
        from: fixedEntry,
        ref: fixedResource,
        effects: { version: 1, remote_writes: "none", author_content: "unchanged" },
      })
      expect(
        await sdk.resolveReference("../SKILL.md", { ...options, from: fixedResource }),
      ).toMatchObject({ from: fixedResource, ref: fixedEntry })
    }
    expect(resolutionReports).toHaveLength(4)
    for (const report of resolutionReports) expect(property(report).total_requests).toBe(0)
    expect(
      await sdk.consume(
        {
          version: sdk.CONSUMER_CONTRACT_VERSION,
          targets: [c.target],
          purpose: "use",
        },
        c.options,
      ),
    ).toMatchObject({
      status: "failed",
      error: { code: "SERVICE_UNAVAILABLE" },
    })
    expect(c.source.requests).toHaveLength(beforeOffline)
    expect(c.source.unexpected).toEqual([])
  } finally {
    await c.source.close()
  }
}, 90000)

test("an entry-ready non-Default becomes a new complete Default without changing accepted old metadata", async () => {
  const c = await sample(false)
  try {
    const consumer = { instance_id: "test_" + randomUUID(), pid: process.pid }
    const before = ready(
      await sdk.consume(
        {
          version: sdk.CONSUMER_CONTRACT_VERSION,
          targets: [c.target],
          purpose: "use",
        },
        { ...c.options, consumer },
      ),
    )
    const old = before.entries.find((entry) => entry.manifest.record.alias === "a")!
    expect(old.manifest.record.default_context).toBe(false)
    await sdk.commitLocalSelection(before.local_reservation!, c.options)
    for (const page of [c.source.notion.main, ...c.source.notion.skills])
      if (page.id === c.f.pages[0]!.id)
        property(page.properties).default = {
          id: "default",
          type: "checkbox",
          checkbox: true,
        }
    await sdk.serviceSync({ library: c.library.library_id }, c.options)
    const view = await sdk.readLocalView(c.options)
    expect(view.failed).toEqual([])
    expect(view.entries).toHaveLength(1)
    const current = view.entries[0]!
    expect(current.record.default_context).toBe(true)
    expect(current.local.artifact_id).not.toBe(old.local.artifact_id)
    expect(await readFile(join(current.local.directory, "references/0.md"), "utf8")).toContain(
      "Resource a 0",
    )
    const previous = ready(
      await sdk.consumeInstalled(
        {
          library: c.library.library_id,
          artifact_ids: [old.local.artifact_id],
          requires: before.entries
            .filter((entry) => entry !== old)
            .map((entry) => entry.local.artifact_id),
        },
        { ...c.options, consumer },
      ),
    )
    expect(
      previous.entries.find((entry) => entry.id === old.id)?.manifest.record.default_context,
    ).toBe(false)
    await sdk.releaseLocalSelection({ instance_id: consumer.instance_id }, c.options)
    expect(c.source.unexpected).toEqual([])
  } finally {
    await c.source.close()
  }
}, 90000)

test("cancellation while reading the local credential fingerprint submits no remote work", async () => {
  const c = await sample(false)
  try {
    const before = property(property(await sdk.serviceStatus(c.options)).totals).operations
    const controller = new AbortController()
    const pending = sdk.consume(
      {
        version: sdk.CONSUMER_CONTRACT_VERSION,
        targets: [c.target],
        purpose: "use",
      },
      { ...c.options, signal: controller.signal },
    )
    controller.abort()
    expect(await pending).toMatchObject({ status: "cancelled" })
    expect(property(property(await sdk.serviceStatus(c.options)).totals).operations).toBe(before)
    expect(c.source.requests).toEqual([])
  } finally {
    await c.source.close()
  }
}, 30000)

test("the resource read budget includes waiting behind another service job", async () => {
  const c = await sample(false, 1, true)
  try {
    const initial = ready(
      await sdk.consume(
        {
          version: sdk.CONSUMER_CONTRACT_VERSION,
          targets: [c.target],
          purpose: "use",
        },
        c.options,
      ),
    )
    const root = initial.entries[0]!
    const selectedPath = join(root.local.directory, lazyPath)
    const ref = fileRef(root.id, lazyPath, root.manifest.snapshot_id)
    expect(root.manifest.files.find((file) => file.path === lazyPath)).toMatchObject({
      sha256: lazyHash,
      bytes: lazyBytes.length,
      mode: "100755",
    })
    await expect(stat(selectedPath)).rejects.toMatchObject({ code: "ENOENT" })
    const hold = c.source.holdNext({
      method: "GET",
      path: "/v1/pages/" + c.f.pages[0]!.id + "/markdown",
    })
    const preparing = sdk.consume(
      {
        version: sdk.CONSUMER_CONTRACT_VERSION,
        targets: [c.target],
        purpose: "use",
        freshness: { policy: "refresh" },
      },
      c.options,
    )
    await hold.reached
    try {
      const before = c.source.requests.length
      const startedAt = Date.now()
      const reports: unknown[] = []
      const result = await sdk.readResources(
        {
          version: sdk.RESOURCE_READ_CONTRACT_VERSION,
          refs: [ref],
          budget: { timeBudgetMs: 200 },
        },
        { ...c.options, onRequestMetrics: (metrics) => reports.push(metrics) },
      )
      expect(result).toMatchObject({
        status: "failed",
        error: { code: "RESOURCE_TIME_BUDGET" },
      })
      expect("files" in result).toBe(false)
      expect(Date.now() - startedAt).toBeLessThan(2000)
      expect(reports).toHaveLength(1)
      // The detached caller has no final daemon receipt; the actual HTTP ledger
      // below proves the queued operation performed no requests before expiry.
      expect(reports[0]).toBeNull()
      expect(c.source.requests).toHaveLength(before)
      expect(property(await sdk.serviceStatus(c.options)).active).toBe(2)
      await expect(stat(selectedPath)).rejects.toMatchObject({
        code: "ENOENT",
      })
    } finally {
      hold.release()
    }
    ready(await preparing)
    const reports: unknown[] = []
    const resource = await sdk.readResources(
      { version: sdk.RESOURCE_READ_CONTRACT_VERSION, refs: [ref] },
      { ...c.options, onRequestMetrics: (metrics) => reports.push(metrics) },
    )
    expect(resource.status, JSON.stringify(resource)).toBe("ready")
    if (resource.status !== "ready")
      throw new Error("The missing selected resource was not installed")
    expect(resource.local).toEqual(root.local)
    expect(resource.files).toEqual([
      expect.objectContaining({
        path: lazyPath,
        sha256: lazyHash,
        bytes: lazyBytes.length,
        mode: "100755",
        encoding: "utf8",
        content: new TextDecoder().decode(lazyBytes),
      }),
    ])
    expect(reports).toHaveLength(1)
    expect(new Uint8Array(await readFile(selectedPath))).toEqual(lazyBytes)
    expect((await stat(selectedPath)).mode & 0o777).toBe(0o555)
    await c.service.close()
    const beforeOffline = c.source.requests.length
    const offlineReports: unknown[] = []
    const options = {
      ...c.options,
      onRequestMetrics: (metrics: unknown) => offlineReports.push(metrics),
    }
    expect(await sdk.readSkill(ref, options)).toMatchObject({
      local: root.local,
      sha256: lazyHash,
      bytes: lazyBytes.length,
      content: new TextDecoder().decode(lazyBytes),
    })
    expect(
      await sdk.readResources(
        { version: sdk.RESOURCE_READ_CONTRACT_VERSION, refs: [ref] },
        options,
      ),
    ).toMatchObject({
      status: "ready",
      local: root.local,
      files: resource.files,
    })
    expect(offlineReports).toHaveLength(2)
    for (const report of offlineReports) expect(property(report).total_requests).toBe(0)
    expect(c.source.requests).toHaveLength(beforeOffline)
    expect(c.source.unexpected).toEqual([])
  } finally {
    await c.source.close()
  }
}, 90000)

test("two explicit consumers share remote work and receive separate cancellable local handoffs", async () => {
  const c = await sample(false)
  try {
    const consumers = [0, 1].map(() => ({
      instance_id: "test_" + randomUUID(),
      pid: process.pid,
    }))
    const results = await Promise.all(
      consumers.map((consumer) =>
        sdk.consume(
          {
            version: sdk.CONSUMER_CONTRACT_VERSION,
            targets: [c.target],
            purpose: "use",
          },
          { ...c.options, consumer },
        ),
      ),
    )
    const first = ready(results[0]!),
      second = ready(results[1]!)
    expect(first.entries.map((entry) => entry.local)).toEqual(
      second.entries.map((entry) => entry.local),
    )
    expect(first.local_reservation?.instance_id).toBe(consumers[0]!.instance_id)
    expect(second.local_reservation?.instance_id).toBe(consumers[1]!.instance_id)
    expect(first.local_reservation?.reservation_id).not.toBe(
      second.local_reservation?.reservation_id,
    )
    expect(
      property(property(await sdk.serviceStatus(c.options)).totals).coalesced,
    ).toBeGreaterThanOrEqual(1)
    await sdk.commitLocalSelection(first.local_reservation!, c.options)
    await sdk.releaseLocalSelection(second.local_reservation!, c.options)
    expect((await sdk.readLocalView(c.options)).entries).toHaveLength(0)
    expect(
      c.source.requests.filter(
        (row: { method: string; path: string }) =>
          row.method !== "GET" && !row.path.endsWith("/query"),
      ),
    ).toEqual([])
    expect(c.source.unexpected).toEqual([])
  } finally {
    await c.source.close()
  }
}, 90000)

test("Default-off withdraws managed visibility while an accepted immutable selection stays readable", async () => {
  const c = await sample()
  try {
    await sdk.serviceSync({ library: c.library.library_id }, c.options)
    const consumer = { instance_id: "test_" + randomUUID(), pid: process.pid }
    const reservation = await sdk.reserveLocalSelection(
      { ...consumer, library: c.library.library_id },
      c.options,
    )
    const selected = reservation.view.entries[0]!
    await sdk.commitLocalSelection(
      {
        instance_id: consumer.instance_id,
        reservation_id: reservation.reservation_id,
      },
      c.options,
    )
    for (const page of [c.source.notion.main, ...c.source.notion.skills])
      if (page.id === c.f.pages[0]!.id)
        property(page.properties).default = {
          id: "default",
          type: "checkbox",
          checkbox: false,
        }
    await sdk.serviceSync({ library: c.library.library_id }, c.options)
    expect((await sdk.readLocalView(c.options)).entries).toHaveLength(0)
    expect(await readdir(reservation.view.projection_root)).toEqual([])
    const fixed = ready(
      await sdk.consumeInstalled(
        {
          library: c.library.library_id,
          artifact_ids: [selected.local.artifact_id],
          requires: selected.requires.map((item) => item.local.artifact_id),
        },
        { ...c.options, consumer },
      ),
    )
    expect(fixed.entries[0]!.local.artifact_id).toBe(selected.local.artifact_id)
    ready(
      await sdk.consume(
        {
          version: sdk.CONSUMER_CONTRACT_VERSION,
          targets: [c.target],
          purpose: "use",
        },
        c.options,
      ),
    )
    await sdk.releaseLocalSelection({ instance_id: consumer.instance_id }, c.options)
    expect(c.source.unexpected).toEqual([])
  } finally {
    await c.source.close()
  }
}, 90000)

test("a late installation cannot restore Default after a newer accepted off observation", async () => {
  const c = await sample()
  try {
    const hold = c.source.holdNext({
      method: "GET",
      path: "/v1/pages/" + c.f.pages[0]!.id + "/markdown",
    })
    const first = sdk.serviceSync({ library: c.library.library_id }, c.options)
    await Promise.race([
      hold.reached,
      first.then((value) => {
        throw new Error(
          "Install finished before the selected body barrier: " + JSON.stringify(value),
        )
      }),
    ])
    let second: Promise<unknown> | undefined
    try {
      const generation = (await sdk.readLocalView(c.options)).generation
      for (const page of [c.source.notion.main, ...c.source.notion.skills])
        if (page.id === c.f.pages[0]!.id)
          property(page.properties).default = {
            id: "default",
            type: "checkbox",
            checkbox: false,
          }
      second = sdk.serviceSync({ library: c.library.library_id }, c.options)
      const deadline = Date.now() + 10000
      while ((await sdk.readLocalView(c.options)).generation <= generation && Date.now() < deadline)
        await new Promise((done) => setTimeout(done, 25))
      expect((await sdk.readLocalView(c.options)).generation).toBeGreaterThan(generation)
      expect((await sdk.readLocalView(c.options)).entries).toHaveLength(0)
    } finally {
      hold.release()
    }
    await Promise.all([first, second])
    const view = await sdk.readLocalView(c.options)
    expect(view.entries).toHaveLength(0)
    expect(await readdir(view.projection_root)).toEqual([])
    expect(c.source.unexpected).toEqual([])
  } finally {
    await c.source.close()
  }
}, 90000)

test("a killed owner releases the OS lock and a new service reuses the same installed generation", async () => {
  const c = await sample()
  try {
    await sdk.serviceSync({ library: c.library.library_id }, c.options)
    const initial = await sdk.readLocalView(c.options)
    const packages = await readdir(join(c.options.env.NTN_SKILLS_HOME, "packages"))
    process.kill(c.service.pid, "SIGKILL")
    const deadline = Date.now() + 5000
    while (!c.service.stopped && Date.now() < deadline)
      await new Promise((done) => setTimeout(done, 20))
    expect(c.service.stopped).toBe(true)
    expect((await sdk.readLocalView(c.options)).revision).toBe(initial.revision)
    const before = c.source.requests.length
    const next = await c.source.startConsumer(c.options.env)
    expect(next.pid).not.toBe(c.service.pid)
    await sdk.serviceSync({ library: c.library.library_id }, c.options)
    expect((await sdk.readLocalView(c.options)).revision).toBe(initial.revision)
    expect(await readdir(join(c.options.env.NTN_SKILLS_HOME, "packages"))).toEqual(packages)
    expect(
      c.source.requests
        .slice(before)
        .filter((row: { path: string }) => row.path.endsWith("/markdown")),
    ).toEqual([])
    expect(property(property(await sdk.serviceStatus(c.options)).totals).total_requests).toBe(
      c.source.requests.length - before,
    )
    expect(c.source.unexpected).toEqual([])
  } finally {
    await c.source.close()
  }
}, 90000)
