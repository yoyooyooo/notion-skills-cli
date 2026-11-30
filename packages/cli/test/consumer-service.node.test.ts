import {
  mkdtemp,
  realpath,
  readFile,
  readlink,
  readdir,
  rename,
  mkdir,
  stat,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { createHash, randomUUID } from "node:crypto"
import { request as httpRequest } from "node:http"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { property } from "../../core/src/model.ts"
import { fileRef } from "../../core/src/ref.ts"
import { skillIdentity } from "../../core/src/shared-content.ts"
import { nativeGraphFixture } from "../../core/test/graph-prepare-live-fixture.ts"
import { librarySchemaResponse } from "../../core/test/library-schema-fixture.ts"
import { currentLibrary, currentSnapshotFixture } from "../../core/test/shared-current-fixture.ts"
import * as sdk from "../src/sdk.ts"
import { consumerServiceRequest } from "../src/consumer-service-client.ts"
import { writeConsumerServiceConfiguration } from "../src/consumer-service.ts"
import {
  consumerServicePaths,
  serviceCredentialFingerprint,
} from "../src/consumer-service-paths.ts"

const { startSdkSourceFixture, startSdkConsumerService } = await import(
  new URL("../../../scripts/sdk-source-fixture.mjs", import.meta.url).href
)
const lazyPath = "scripts/read-only.sh"
const lazyBytes = new TextEncoder().encode("#!/bin/sh\nprintf 'service-owned immutable bytes\\n'\n")
const lazyHash = createHash("sha256").update(lazyBytes).digest("hex")
async function sample(
  defaultContext = true,
  concurrency = 2,
  lazy = false,
  consumerOptions: { entrypoint?: string } = {},
) {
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
  const service = await source.startConsumer(env, consumerOptions)
  const target = fileRef(skillIdentity(library.library_id, lazy ? "demo" : "a"), "SKILL.md")
  return { root, f, source, options, library, service, target }
}
const ready = (value: sdk.ConsumeResult) => {
  expect(value.status, JSON.stringify(value)).toBe("ready")
  if (value.status !== "ready") throw new Error("Preparation was not ready")
  return value
}

test("failed atomic service writes clean only their own pending files and recover", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "ntn-service-status-failure-"))
  const env = {
    PATH: process.env.PATH,
    NTN_SKILLS_HOME: join(root, "state"),
    NTN_SKILLS_CONFIG_HOME: join(root, "config"),
    NTN_SKILLS_CACHE_HOME: join(root, "cache"),
    NTN_SKILLS_SCHEDULER_ROOT: join(root, "scheduler"),
  }
  const configuration = {
    version: 1 as const,
    libraries: [],
    observe_interval_ms: 1000,
    preparation_concurrency: 1,
  }
  const blockedConfig = join(root, "blocked-config")
  const configTarget = join(blockedConfig, "consumer-service.json")
  const configForeign = "consumer-service.json." + randomUUID() + ".pending"
  await mkdir(configTarget, { recursive: true })
  await writeFile(join(configTarget, "sentinel"), "keep config directory")
  await writeFile(join(blockedConfig, configForeign), "keep unrelated pending")
  await expect(
    writeConsumerServiceConfiguration(configuration, {
      ...env,
      NTN_SKILLS_CONFIG_HOME: blockedConfig,
    }),
  ).rejects.toMatchObject({ code: "EISDIR", syscall: "rename" })
  expect((await readdir(blockedConfig)).filter((name) => name.endsWith(".pending"))).toEqual([
    configForeign,
  ])
  expect(await readFile(join(configTarget, "sentinel"), "utf8")).toBe("keep config directory")
  expect(await readFile(join(blockedConfig, configForeign), "utf8")).toBe("keep unrelated pending")

  await writeConsumerServiceConfiguration(configuration, env)
  const paths = consumerServicePaths(env)
  const statusPath = join(paths.serviceRoot, "status.json")
  const foreignPending = "status.json." + randomUUID() + ".pending"
  await mkdir(statusPath, { recursive: true })
  await writeFile(join(statusPath, "sentinel"), "keep status directory")
  await writeFile(join(paths.serviceRoot, foreignPending), "keep unrelated pending")
  const service = await startSdkConsumerService(env)
  try {
    await expect
      .poll(() => service.stderr().split("EISDIR").length - 1, { timeout: 5000 })
      .toBeGreaterThanOrEqual(4)
    await expect
      .poll(
        async () => (await readdir(paths.serviceRoot)).filter((name) => name.endsWith(".pending")),
        { timeout: 2000 },
      )
      .toEqual([foreignPending])
    expect(await readFile(join(statusPath, "sentinel"), "utf8")).toBe("keep status directory")
    expect(await readFile(join(paths.serviceRoot, foreignPending), "utf8")).toBe(
      "keep unrelated pending",
    )
    expect(property(await sdk.serviceStatus({ env })).pid).toBe(service.pid)

    const retainedDirectory = join(paths.serviceRoot, "blocked-status-retained")
    await rename(statusPath, retainedDirectory)
    await expect
      .poll(async () => JSON.parse(await readFile(statusPath, "utf8")).pid, { timeout: 5000 })
      .toBe(service.pid)
    const published = JSON.parse(await readFile(statusPath, "utf8"))
    expect(published.configuration).toEqual(configuration)
    expect(published.active).toBe(0)
    expect(await readFile(join(retainedDirectory, "sentinel"), "utf8")).toBe(
      "keep status directory",
    )

    const { DatabaseSync } = await import("node:sqlite")
    const owner = new DatabaseSync(join(paths.serviceRoot, "owner.sqlite"))
    try {
      expect(() => owner.exec("BEGIN IMMEDIATE")).toThrow("database is locked")
      await consumerServiceRequest("stop", {}, { env })
      // server.close() unlinks the socket before stop's final persistence. The
      // lifetime lock is released only after that write has completed.
      await expect
        .poll(
          () => {
            try {
              owner.exec("BEGIN IMMEDIATE; ROLLBACK;")
              return true
            } catch (error) {
              if (property(error).errcode !== 5) throw error
              return false
            }
          },
          { timeout: 5000 },
        )
        .toBe(true)
    } finally {
      owner.close()
    }
    await service.close()
    expect(service.stopped).toBe(true)
    expect((await readdir(paths.serviceRoot)).filter((name) => name.endsWith(".pending"))).toEqual([
      foreignPending,
    ])
    expect(await readFile(join(paths.serviceRoot, foreignPending), "utf8")).toBe(
      "keep unrelated pending",
    )
  } finally {
    await service.close()
  }
}, 20000)

test.each(["valid", "invalid"] as const)(
  "a stopped service rejects a late %s configuration without starting or publishing work",
  async (outcome) => {
    const gate = await mkdtemp(join(await realpath(tmpdir()), "ntn-service-late-config-"))
    const entrypoint = join(gate, "gated-entry.mjs")
    await writeFile(
      entrypoint,
      [
        'import fs from "node:fs/promises";',
        'import { syncBuiltinESMExports } from "node:module";',
        'import { join } from "node:path";',
        "const gate = " + JSON.stringify(gate) + ";",
        'const config = join(process.env.NTN_SKILLS_CONFIG_HOME, "consumer-service.json");',
        "const read = fs.readFile.bind(fs), write = fs.writeFile.bind(fs);",
        "let configurationReads = 0;",
        "fs.readFile = async function(path, ...args) {",
        "  if (String(path) === config && ++configurationReads === 2) {",
        '    await write(join(gate, "blocked"), "blocked");',
        "    const deadline = Date.now() + 15000;",
        "    for (;;) {",
        '      try { await read(join(gate, "release")); break; }',
        '      catch (error) { if (error.code !== "ENOENT") throw error; }',
        '      if (Date.now() > deadline) throw new Error("Private configuration gate timed out");',
        "      await new Promise(resolve => setTimeout(resolve, 25));",
        "    }",
        '    await write(join(gate, "released"), "released");',
        "  }",
        "  return read(path, ...args);",
        "};",
        "syncBuiltinESMExports();",
        "const { runConsumerService } = await import(" +
          JSON.stringify(new URL("../src/consumer-service.ts", import.meta.url).href) +
          ");",
        "await runConsumerService(process.env);",
        'await write(join(gate, "returned"), "returned");',
      ].join("\n"),
      { mode: 0o600 },
    )
    const c = await sample(false, 1, false, { entrypoint })
    try {
      await expect
        .poll(() => readFile(join(gate, "blocked"), "utf8"), { timeout: 3000 })
        .toBe("blocked")
      expect(c.source.requests).toHaveLength(0)
      const paths = consumerServicePaths(c.options.env)
      const { DatabaseSync } = await import("node:sqlite")
      const owner = new DatabaseSync(join(paths.serviceRoot, "owner.sqlite"))
      try {
        expect(() => owner.exec("BEGIN IMMEDIATE")).toThrow("database is locked")
        await consumerServiceRequest("stop", {}, c.options)
        await expect
          .poll(
            () => {
              try {
                owner.exec("BEGIN IMMEDIATE; ROLLBACK;")
                return true
              } catch (error) {
                if (property(error).errcode !== 5) throw error
                return false
              }
            },
            { timeout: 3000 },
          )
          .toBe(true)
      } finally {
        owner.close()
      }
      await expect
        .poll(() => readFile(join(gate, "returned"), "utf8"), { timeout: 3000 })
        .toBe("returned")
      const statusPath = join(paths.serviceRoot, "status.json")
      const finalStatus = await readFile(statusPath)
      const finalMtime = (await stat(statusPath)).mtimeMs
      await writeFile(
        paths.configuration,
        outcome === "invalid"
          ? "{"
          : JSON.stringify({
              version: 1,
              libraries: [c.library.library_id],
              observe_interval_ms: 1000,
              preparation_concurrency: 1,
            }),
      )
      await writeFile(join(gate, "release"), "release")
      await expect
        .poll(() => readFile(join(gate, "released"), "utf8"), { timeout: 3000 })
        .toBe("released")
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(c.source.requests).toHaveLength(0)
      expect(await readFile(statusPath)).toEqual(finalStatus)
      expect((await stat(statusPath)).mtimeMs).toBe(finalMtime)
      expect(
        (await readdir(paths.serviceRoot)).filter((name) => name.endsWith(".pending")),
      ).toEqual([])
    } finally {
      await c.source.close()
    }
  },
  20000,
)

test.each(["missing", "directory"] as const)(
  "socket cleanup with a %s path precedes owner handoff and cannot unlink the successor",
  async (outcome) => {
    const gate = await mkdtemp(join(await realpath(tmpdir()), "ntn-service-socket-handoff-"))
    const entrypoint = join(gate, "gated-entry.mjs")
    await writeFile(
      entrypoint,
      [
        'import fs from "node:fs/promises";',
        'import http from "node:http";',
        'import { syncBuiltinESMExports } from "node:module";',
        'import { join } from "node:path";',
        "const gate = " + JSON.stringify(gate) + ";",
        "const { consumerServicePaths } = await import(" +
          JSON.stringify(new URL("../src/consumer-service-paths.ts", import.meta.url).href) +
          ");",
        "const socket = consumerServicePaths(process.env).socket;",
        "const unlink = fs.unlink.bind(fs), read = fs.readFile.bind(fs), write = fs.writeFile.bind(fs);",
        "const create = http.createServer.bind(http);",
        "http.createServer = function(...args) {",
        "  const server = create(...args);",
        '  server.on("request", request => {',
        '    if (request.headers["x-socket-handoff-hold"] === "1") void write(join(gate, "request-held"), "held");',
        "  });",
        '  server.once("close", () => { void write(join(gate, "native-closed"), "closed"); });',
        "  return server;",
        "};",
        "let socketUnlinks = 0;",
        "fs.unlink = async function(path, ...args) {",
        "  if (String(path) === socket && ++socketUnlinks === 2) {",
        '    await write(join(gate, "blocked"), "blocked");',
        "    const deadline = Date.now() + 15000;",
        "    for (;;) {",
        '      try { await read(join(gate, "release")); break; }',
        '      catch (error) { if (error.code !== "ENOENT") throw error; }',
        '      if (Date.now() > deadline) throw new Error("Private socket cleanup gate timed out");',
        "      await new Promise(resolve => setTimeout(resolve, 25));",
        "    }",
        "    try { return await unlink(path, ...args); }",
        "    catch (error) {",
        '      await write(join(gate, "unlink-error"), JSON.stringify({code:error.code,syscall:error.syscall}));',
        "      throw error;",
        "    }",
        "  }",
        "  return unlink(path, ...args);",
        "};",
        "syncBuiltinESMExports();",
        "const { runConsumerService } = await import(" +
          JSON.stringify(new URL("../src/consumer-service.ts", import.meta.url).href) +
          ");",
        "try {",
        "  await runConsumerService(process.env);",
        '  await write(join(gate, "returned"), "returned");',
        "} catch (error) {",
        '  await write(join(gate, "failed"), JSON.stringify({code:error.code,syscall:error.syscall}));',
        "}",
      ].join("\n"),
      { mode: 0o600 },
    )
    const c = await sample(false, 1, false, { entrypoint })
    const paths = consumerServicePaths(c.options.env)
    const { DatabaseSync } = await import("node:sqlite")
    const owner = new DatabaseSync(join(paths.serviceRoot, "owner.sqlite"))
    let held: ReturnType<typeof httpRequest> | undefined
    let successor: Awaited<ReturnType<typeof startSdkConsumerService>> | undefined
    const released = () => {
      try {
        owner.exec("BEGIN IMMEDIATE; ROLLBACK;")
        return true
      } catch (error) {
        if (property(error).errcode !== 5) throw error
        return false
      }
    }
    const freshStatus = async () => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          "const { consumerServiceRequest } = await import(" +
            JSON.stringify(new URL("../src/consumer-service-client.ts", import.meta.url).href) +
            "); const result = await consumerServiceRequest('status', {}, {env:process.env,deadline:Date.now()+2000}); console.log(JSON.stringify({pid:result.pid,client_pid:process.pid}));",
        ],
        { env: c.options.env, timeout: 5000 },
      )
      return JSON.parse(stdout) as { pid: number; client_pid: number }
    }
    try {
      if (outcome === "missing") {
        // Keep a real old HTTP connection active so its native close event occurs
        // after the successor binds. This must not remove the new socket either.
        held = httpRequest({
          socketPath: paths.socket,
          method: "POST",
          path: "/v2/consumer",
          agent: false,
          headers: { "content-type": "application/json", "x-socket-handoff-hold": "1" },
        })
        held.on("error", () => {})
        held.write("{")
        await expect
          .poll(() => readFile(join(gate, "request-held"), "utf8"), { timeout: 3000 })
          .toBe("held")
      }
      await consumerServiceRequest("stop", {}, c.options)
      await expect
        .poll(() => readFile(join(gate, "blocked"), "utf8"), { timeout: 3000 })
        .toBe("blocked")
      expect(() => owner.exec("BEGIN IMMEDIATE")).toThrow("database is locked")
      await expect(stat(paths.socket)).rejects.toMatchObject({ code: "ENOENT" })
      if (outcome === "directory") {
        await expect
          .poll(() => readFile(join(gate, "native-closed"), "utf8"), { timeout: 3000 })
          .toBe("closed")
        await mkdir(paths.socket)
        await writeFile(join(paths.socket, "sentinel"), "keep socket obstruction")
      } else {
        await expect(stat(join(gate, "native-closed"))).rejects.toMatchObject({ code: "ENOENT" })
      }
      await writeFile(join(gate, "release"), "release")
      await expect.poll(released, { timeout: 3000 }).toBe(true)
      if (outcome === "directory") {
        await expect
          .poll(async () => JSON.parse(await readFile(join(gate, "failed"), "utf8")), {
            timeout: 3000,
          })
          .toMatchObject({ syscall: "unlink" })
        const original = JSON.parse(await readFile(join(gate, "unlink-error"), "utf8"))
        expect(JSON.parse(await readFile(join(gate, "failed"), "utf8"))).toEqual(original)
        expect(["EISDIR", "EPERM"]).toContain(original.code)
        await rename(paths.socket, join(gate, "blocked-socket-retained"))
        expect(await readFile(join(gate, "blocked-socket-retained", "sentinel"), "utf8")).toBe(
          "keep socket obstruction",
        )
      }
      successor = await startSdkConsumerService(c.options.env)
      const before = await freshStatus()
      expect(before.pid).toBe(successor.pid)
      const bound = await stat(paths.socket)
      held?.destroy()
      await expect
        .poll(() => readFile(join(gate, "native-closed"), "utf8"), { timeout: 3000 })
        .toBe("closed")
      if (outcome === "missing") {
        await expect
          .poll(() => readFile(join(gate, "returned"), "utf8"), { timeout: 3000 })
          .toBe("returned")
      }
      await c.service.close()
      expect(c.service.stopped).toBe(true)
      expect(successor.stopped).toBe(false)
      expect(() => owner.exec("BEGIN IMMEDIATE")).toThrow("database is locked")
      const after = await freshStatus()
      expect(after.pid).toBe(successor.pid)
      expect(after.client_pid).not.toBe(before.client_pid)
      const retained = await stat(paths.socket)
      expect([retained.dev, retained.ino]).toEqual([bound.dev, bound.ino])
      expect(c.source.requests).toEqual([])
      await consumerServiceRequest("stop", {}, c.options)
      await expect.poll(released, { timeout: 3000 }).toBe(true)
      await successor.close()
      expect(successor.stopped).toBe(true)
    } finally {
      owner.close()
      held?.destroy()
      await writeFile(join(gate, "release"), "release")
      await successor?.close()
      await c.source.close()
    }
  },
  30000,
)

test("the service enforces foreground deadline and authorization capability at the wire boundary", async () => {
  const c = await sample(false)
  const paths = consumerServicePaths(c.options.env)
  const credential = await serviceCredentialFingerprint(c.options.env)
  const invoke = (patch: object) =>
    new Promise<Record<string, unknown>>((done, reject) => {
      const body = JSON.stringify({
        version: 2,
        id: randomUUID(),
        method: "contentSearch",
        roots: paths.identity,
        deadline: Date.now() + 10_000,
        can_authorize: false,
        credential,
        input: {
          value: { query: "owned deadline probe" },
          options: {
            library: c.library.library_id,
            consumer: { instance_id: "owned-wire-" + randomUUID(), pid: process.pid },
          },
        },
        ...patch,
      })
      const request = httpRequest(
        {
          socketPath: paths.socket,
          path: "/v2/consumer",
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
          },
        },
        (response) => {
          const chunks: Buffer[] = []
          response.on("data", (chunk: Buffer) => chunks.push(chunk))
          response.once("error", reject)
          response.once("end", () => {
            try {
              expect(response.headers["content-type"]).toBe("application/x-ndjson")
              const lines = Buffer.concat(chunks).toString("utf8").trimEnd().split("\n")
              expect(lines).toHaveLength(1)
              done(property(JSON.parse(lines[0]!)))
            } catch (error) {
              reject(error)
            }
          })
        },
      )
      request.once("error", reject)
      request.end(body)
    })
  try {
    for (const patch of [
      { deadline: null },
      { deadline: 1.5 },
      { deadline: Number.MAX_SAFE_INTEGER + 1 },
      { deadline: Date.now() + 600000 },
      { can_authorize: "true" },
      { method: "status", can_authorize: true },
    ]) {
      expect(await invoke(patch)).toMatchObject({
        type: "error",
        error: { code: "INVALID_ARGUMENT" },
      })
    }
    expect(await invoke({ version: 1 })).toMatchObject({
      type: "error",
      error: { code: "SERVICE_PROTOCOL_MISMATCH" },
    })
    expect(await invoke({ deadline: Date.now() - 1 })).toMatchObject({
      type: "error",
      error: { code: "SERVICE_WAIT_TIMEOUT" },
    })
    expect(c.source.requests).toHaveLength(0)
    // This raw caller has no client-side timer: the daemon must enforce the deadline itself.
    const started = Date.now()
    expect(await invoke({ deadline: Date.now() + 50 })).toMatchObject({
      type: "error",
      error: { code: "SERVICE_WAIT_TIMEOUT" },
    })
    expect(Date.now() - started).toBeLessThan(2000)
  } finally {
    await c.source.close()
  }
})

test("one service installs complete Defaults, keeps zero-change storage stable and survives offline consumption", async () => {
  const c = await sample()
  try {
    const syncReports: unknown[] = []
    const syncOptions = {
      ...c.options,
      onRequestMetrics: (metrics: unknown) => syncReports.push(metrics),
    }
    const sync = property(await sdk.serviceSync({ library: c.library.library_id }, syncOptions))
    expect(sync.results, JSON.stringify(sync)).toBeDefined()
    expect(syncReports).toEqual([null])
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
    expect(status.http_accounting).toEqual({
      included: ["notion_rest"],
      unmetered: ["notion_mcp", "oauth"],
    })
    expect(property(status.totals).total_requests).toBe(c.source.requests.length)
    await c.service.close()
    const beforeOffline = c.source.requests.length
    await expect(
      sdk.serviceSync({ library: c.library.library_id }, syncOptions),
    ).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" })
    expect(syncReports).toEqual([null, null])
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

test("service projection reports foreign entries and filesystem failures without invalidating installed files", async () => {
  const c = await sample()
  try {
    await sdk.serviceSync({ library: c.library.library_id }, c.options)
    const view = await sdk.readLocalView(c.options)
    const entry = view.entries[0]!
    const names = await readdir(view.projection_root)
    expect(names).toHaveLength(1)
    const link = join(view.projection_root, names[0]!)
    await rename(link, join(c.root, "original-owned-link"))
    await writeFile(link, "foreign entry must survive")
    const conflict = property(await sdk.serviceSync({ library: c.library.library_id }, c.options))
    expect(conflict).toMatchObject({
      results: [
        {
          view: { revision: view.revision, entries: [{ id: entry.id }] },
          projection: { state: "blocked", conflicts: [link], revision: view.revision },
        },
      ],
    })
    expect(await sdk.serviceStatus(c.options)).toMatchObject({
      projections: [{ state: "blocked", conflicts: [link], library_id: c.library.library_id }],
    })
    expect(await readFile(link, "utf8")).toBe("foreign entry must survive")
    expect(await readFile(entry.local.entry_path, "utf8")).toContain("# a instruction")
    await rename(link, join(c.root, "preserved-foreign-entry"))
    expect(await sdk.serviceSync({ library: c.library.library_id }, c.options)).toMatchObject({
      results: [{ projection: { state: "ready", conflicts: [] } }],
    })
    expect(await readlink(link)).toBe(entry.local.directory)
    const saved = join(c.root, "saved-projection-root")
    await rename(view.projection_root, saved)
    await writeFile(view.projection_root, "foreign root must survive")
    expect(await sdk.serviceSync({ library: c.library.library_id }, c.options)).toMatchObject({
      results: [{ view: { revision: view.revision }, projection: { state: "failed" } }],
    })
    expect(await sdk.serviceStatus(c.options)).toMatchObject({
      projections: [{ state: "failed", error: "EEXIST" }],
    })
    expect(await readFile(view.projection_root, "utf8")).toBe("foreign root must survive")
    await rename(view.projection_root, join(c.root, "preserved-foreign-root"))
    await rename(saved, view.projection_root)
    expect(await sdk.serviceSync({ library: c.library.library_id }, c.options)).toMatchObject({
      results: [{ projection: { state: "ready", conflicts: [], revision: view.revision } }],
    })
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
    const requestsAfterProducer = c.source.requests.length
    const drained = Date.now() + 5000
    while (property(await sdk.serviceStatus(c.options)).active !== 0 && Date.now() < drained)
      await new Promise((done) => setTimeout(done, 20))
    const afterExpiry = property(await sdk.serviceStatus(c.options))
    expect(afterExpiry.active).toBe(0)
    const expired = (afterExpiry.results as Array<Record<string, unknown>>).filter(
      (job) => job.method === "readResources",
    )
    expect(expired).toHaveLength(1)
    expect(expired[0]).toMatchObject({
      state: "failed",
      error: "RESOURCE_TIME_BUDGET",
      requests: 0,
      unknown_metrics: 0,
    })
    expect(c.source.requests).toHaveLength(requestsAfterProducer)
    await expect(stat(selectedPath)).rejects.toMatchObject({ code: "ENOENT" })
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
    const { runConsumerService } = await import("../src/consumer-service.ts")
    await expect(runConsumerService(c.options.env)).rejects.toMatchObject({
      code: "SERVICE_ALREADY_RUNNING",
    })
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
