import { artifactFileKey, artifactManifestKey } from "../src/artifact-files.ts"
import { createHash } from "node:crypto"
import { spawn, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rename, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { expect, test, vi } from "vitest"
import { ConfigProvider, Effect } from "effect"
import {
  consume,
  decodeConsumeResult,
  decodeResourceReadResult,
  readSkill,
  listSkill,
  readResources,
  serviceStatus,
  SkillsError,
} from "../../cli/src/sdk.ts"
import { nodeRuntime } from "../../cli/src/runtime.ts"
import { readResources as readServiceResources } from "../../cli/src/service-operations.ts"
import { clearCache, locallySelectedScope } from "../src/cache.ts"
import { property } from "../src/model.ts"
import { canonicalSharedJson } from "../src/shared-records.ts"
import { librarySchemaResponse } from "./library-schema-fixture.ts"
import { currentSourceConsumerFixture } from "./shared-current-source-consumer-fixture.ts"
import {
  currentSnapshotFixture,
  currentId,
  currentRich,
  currentLibrary as library,
  currentSkillPage as skillPage,
} from "./shared-current-fixture.ts"

const { startSdkSourceFixture } = await import(
  new URL("../../../scripts/sdk-source-fixture.mjs", import.meta.url).href
)
type Source = Awaited<ReturnType<typeof startSdkSourceFixture>>
const raw = new TextEncoder().encode("#!/bin/sh\nprintf 'immutable bytes only\\n'\n")
const hash = createHash("sha256").update(raw).digest("hex")
const recordsPath = `/v1/data_sources/${library.records.data_source_id}/query`

test("public consumption uses each independent service startup environment for its actual Git executable", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "sdk-public-git-env-"))
  const sdk = join(root, "sdk.mjs")
  // Build only this test-owned SDK; shared dist and installed packages stay untouched.
  const build = spawnSync(
    "bun",
    [
      "build",
      new URL("../../cli/src/sdk.ts", import.meta.url).pathname,
      "--target=node",
      "--format=esm",
      "--outfile",
      sdk,
    ],
    { encoding: "utf8" },
  )
  expect(build.status, build.stderr).toBe(0)
  const f = await currentSourceConsumerFixture()
  await f.select(
    [
      {
        path: "SKILL.md",
        bytes: new TextEncoder().encode("# Controlled Source\n"),
        mode: "100644",
      },
    ],
    "git",
  )
  f.bind("SKILL.md")
  const main = {
    ...structuredClone(f.main),
    parent: { ...f.main.parent, database_id: library.skills.database_id },
  }
  const service = await startSdkSourceFixture(
    {
      notion: {
        library,
        main,
        skills: [main],
        files: structuredClone(f.files),
        records: [],
        sources: structuredClone([...f.sources.values()]),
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
  try {
    const ledger = join(root, "git-children.jsonl")
    for (const name of ["parent", "one", "two"]) {
      const bin = join(root, name, "bin")
      await mkdir(bin, { recursive: true })
      // Even a regression runs the parent's denying shim, never a real Git fetch.
      await writeFile(
        join(bin, "git"),
        `#!${process.execPath}\nconst fs=require('node:fs'),args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(ledger)},JSON.stringify({executable:${JSON.stringify(name)},value:process.env.NTN_SDK_TEST_VALUE??null,terminal:process.env.GIT_TERMINAL_PROMPT,trace:process.env.GIT_TRACE2_EVENT,gitDirCleared:process.env.GIT_DIR===undefined,operation:args.includes('fetch')?'fetch':args.includes('--version')?'version':'local'})+'\\n');
if(${JSON.stringify(name)}==='parent')process.exit(129);
if(args.includes('--version'))console.log('git version controlled-sdk-env');
process.exit(args.includes('fetch')?17:0);\n`,
        { mode: 0o700 },
      )
    }
    const cases = ["one", "two"].map((name) => ({
      name,
      options: {
        cwd: root,
        library: library.library_id,
        env: {
          PATH: join(root, name, "bin"),
          HOME: root,
          NTN_SDK_TEST_VALUE: name,
          GIT_DIR: "/controlled/cleared",
          GIT_TRACE2_EVENT: "/controlled/not-opened",
          NOTION_API_TOKEN: "controlled-sdk-env-token",
          NOTION_API_BASE_URL: service.origin,
          NTN_SKILLS_HOME: join(root, name, "state"),
          NTN_SKILLS_CONFIG_HOME: join(root, name, "config"),
          NTN_SKILLS_CACHE_HOME: join(root, name, "cache"),
          NTN_SKILLS_SCHEDULER_ROOT: join(root, name, "scheduler"),
          NTN_SKILLS_FIXED_GIT_TRANSPORT: "git",
          NTN_SKILLS_NOTION_INTERVAL_MS: "100",
        },
      },
    }))
    const parentEnvironment = {
      ...cases[0]!.options.env,
      PATH: join(root, "parent", "bin"),
      TMPDIR: root,
      NTN_SDK_TEST_VALUE: "inherited",
      NTN_SKILLS_HOME: join(root, "parent", "state"),
      NTN_SKILLS_CONFIG_HOME: join(root, "parent", "config"),
      NTN_SKILLS_CACHE_HOME: join(root, "parent", "cache"),
      NTN_SKILLS_SCHEDULER_ROOT: join(root, "parent", "scheduler"),
    }
    await Promise.all([
      ...cases.map((item) => service.startConsumer(item.options.env)),
      service.startConsumer(parentEnvironment),
    ])
    await writeFile(
      join(root, "input.json"),
      JSON.stringify({ sdk, cases, ledger, target: skillPage }),
    )
    const runner = join(root, "run.mjs")
    await writeFile(
      runner,
      `import {readFile,writeFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';
const input=JSON.parse(await readFile(process.argv[2],'utf8'));const sdk=await import(pathToFileURL(input.sdk));
const rows=await Promise.all(input.cases.map(async c=>({name:c.name,result:await sdk.consume({version:2,purpose:'use',targets:[input.target]}, {...c.options,signal:AbortSignal.timeout(10000)})})));
const explicitCalls=(await readFile(input.ledger,'utf8')).trim().split('\\n').length;
const inherited=await sdk.consume({version:2,purpose:'use',targets:[input.target]}, {library:input.cases[0].options.library,cwd:input.cases[0].options.cwd,signal:AbortSignal.timeout(10000)});
await writeFile(process.argv[3],JSON.stringify({rows,explicitCalls,inherited}));\n`,
    )
    const child = spawn(
      process.execPath,
      [runner, join(root, "input.json"), join(root, "result.json")],
      {
        cwd: root,
        env: parentEnvironment,
        stdio: ["ignore", "pipe", "pipe"],
      },
    )
    const stdout: Buffer[] = [],
      stderr: Buffer[] = []
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk))
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject)
      child.once("close", resolve)
    })
    expect(code, Buffer.concat(stderr).toString()).toBe(0)
    const { rows, explicitCalls, inherited } = JSON.parse(
      await readFile(join(root, "result.json"), "utf8"),
    )
    for (const row of rows)
      expect(row.result).toMatchObject({
        status: "failed",
        error: {
          code: "UPSTREAM_GIT_FAILED",
          details: { operation: "fetch", exit_code: 17 },
        },
      })
    expect(inherited).toMatchObject({
      status: "failed",
      error: { code: "UPSTREAM_GIT_RUNTIME_UNSUPPORTED" },
    })
    const calls = (await readFile(ledger, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
    expect(calls.slice(0, explicitCalls).some((call) => call.executable === "parent")).toBe(false)
    expect(calls.slice(explicitCalls)).toHaveLength(2)
    expect(
      calls
        .slice(explicitCalls)
        .every((call) => call.executable === "parent" && call.value === "inherited"),
    ).toBe(true)
    for (const name of ["one", "two"]) {
      const own = calls.filter((call) => call.executable === name)
      expect(own.some((call) => call.operation === "fetch")).toBe(true)
      expect(
        own.every(
          (call) =>
            call.value === name &&
            call.terminal === "0" &&
            call.trace === "0" &&
            call.gitDirCleared,
        ),
      ).toBe(true)
    }
    expect(service.unexpected).toEqual([])
    expect(
      service.requests.every(
        (request: { method: string; path: string }) =>
          request.method === "GET" || request.path.endsWith("/query"),
      ),
    ).toBe(true)
  } finally {
    await service.close()
    console.info(JSON.stringify({ publicSdkGitEnvironmentEvidence: root }))
  }
})

async function sample(currentSource?: Record<string, unknown>, required = false) {
  const f = currentSnapshotFixture({ fileCount: 1 })
  await f.resource(0, "scripts/read-only.sh", raw, "100755")
  const main = {
    ...structuredClone(f.main),
    parent: { ...f.main.parent, database_id: library.skills.database_id },
  }
  const skills = [structuredClone(main)]
  if (required) {
    const child = structuredClone(main)
    child.id = currentId(902)
    child.properties["Skill ID"] = currentRich("skill-id", "required")
    child.properties["Main File ID"] = currentRich("main-id", "main-required")
    main.properties.requires.relation = [{ id: child.id }]
    skills[0] = structuredClone(main)
    skills.push(child)
    f.bodies.set(child.id, "# Required body\n\nThe complete required instruction.\n")
  }
  return {
    notion: {
      library,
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
      main,
      skills,
      files: structuredClone(f.files),
      records: structuredClone([...f.records.values()]),
      sources: currentSource === undefined ? [] : [currentSource],
      bodies: Object.fromEntries(f.bodies),
    },
  }
}

async function idle(source: Source) {
  await vi.waitFor(() => {
    for (const row of source.requests) expect(row.closed_monotonic_ns).not.toBeNull()
  })
}

async function setup(
  use: (input: {
    source: Source
    root: string
    options: Awaited<ReturnType<typeof bootstrap>>["options"]
    input: Awaited<ReturnType<typeof bootstrap>>["input"]
    snapshotId: string
    other: (name: string) => ReturnType<typeof bootstrap>
  }) => Promise<void>,
  fixtureOptions: {
    emptyFirstRecordsPage?: boolean
    currentSource?: Record<string, unknown>
    preparationConcurrency?: number
  } = {},
) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "sdk-immutable-read-"))
  const source = await startSdkSourceFixture(
    await sample(fixtureOptions.currentSource),
    join(root, "requests.jsonl"),
    { emptyFirstRecordsPage: fixtureOptions.emptyFirstRecordsPage },
  )
  const other = (name: string) =>
    bootstrap(source, root, name, fixtureOptions.preparationConcurrency)
  try {
    const first = await other("first")
    await idle(source)
    source.setPhase("read")
    await use({ source, root, ...first, other })
    expect(source.unexpected).toEqual([])
  } finally {
    await source.close()
    console.info(JSON.stringify({ immutableSdkEvidence: root }))
  }
}

function sdkOptions(source: Source, root: string, name: string) {
  const directory = join(root, name)
  const env = {
    NOTION_API_TOKEN: "immutable-controlled-token",
    NOTION_WORKSPACE_ID: "",
    NOTION_API_BASE_URL: source.origin,
    NTN_SKILLS_HOME: join(directory, "state"),
    NTN_SKILLS_CONFIG_HOME: join(directory, "config"),
    NTN_SKILLS_CACHE_HOME: join(directory, "cache"),
    NTN_SKILLS_SCHEDULER_ROOT: join(root, "scheduler"),
    NTN_SKILLS_NOTION_INTERVAL_MS: "100",
    NTN_SKILLS_REQUEST_TRACE_LIMIT: "10000",
  }
  return { env, library: library.library_id, metrics: true }
}

async function restartConsumer(source: Source, environment: ReturnType<typeof sdkOptions>["env"]) {
  await (await source.startConsumer(environment)).close()
  return source.startConsumer(environment)
}

async function bootstrap(
  source: Source,
  root: string,
  name: string,
  preparationConcurrency?: number,
) {
  const options = sdkOptions(source, root, name)
  const { env } = options
  if (preparationConcurrency !== undefined) {
    await mkdir(env.NTN_SKILLS_CONFIG_HOME, { recursive: true })
    await writeFile(
      join(env.NTN_SKILLS_CONFIG_HOME, "consumer-service.json"),
      JSON.stringify({
        version: 1,
        libraries: [],
        preparation_concurrency: preparationConcurrency,
      }),
    )
  }
  await source.startConsumer(env)
  const main = await readSkill(skillPage, options)
  const directoryRef = new URL(main.ref)
  directoryRef.pathname = "/"
  directoryRef.searchParams.delete("file_id")
  const listing = await listSkill(directoryRef.toString(), options)
  const selected = listing.files.find((file) => file.path === "scripts/read-only.sh")
  expect(selected?.sha256).toBe(hash)
  if (selected === undefined) throw new Error("The public inventory lost its exact resource")
  await expect(
    readFile(join(env.NTN_SKILLS_HOME, artifactFileKey(main.snapshot_id, "scripts/read-only.sh"))),
  ).rejects.toMatchObject({
    code: "ENOENT",
  })
  return {
    options,
    snapshotId: main.snapshot_id,
    input: {
      version: 2 as const,
      refs: [selected.ref],
      budget: { maxFiles: 1, maxBytes: 1024, timeBudgetMs: 30000 },
    },
  }
}

const bodyCalls = (source: Source) =>
  source.requests.filter(
    (row: { phase: string; path: string }) => row.phase === "read" && row.path === recordsPath,
  )
async function joinedEligibility(source: Source, timeBudgetMs: number, sourceQueries = 2) {
  await vi.waitFor(
    () =>
      expect(
        source.requests.filter(
          (row: { phase: string; path: string; terminal: string }) =>
            row.phase === "read" &&
            row.path === `/v1/data_sources/${library.sources.data_source_id}/query` &&
            row.terminal === "finished",
        ),
      ).toHaveLength(sourceQueries),
    // Current eligibility uses the public SDK's budget, not vi.waitFor's 1 s default.
    { timeout: timeBudgetMs },
  )
  // Contributions (then selected Sources, when present) complete HTTP eligibility.
  // Files alone leaves that check pending.
  // The server observes its completion, while joining is local work.
  await new Promise((resolve) => setTimeout(resolve, 50))
}
function ready(result: Awaited<ReturnType<typeof readResources>>) {
  expect(result.status, JSON.stringify(result)).toBe("ready")
  if (result.status !== "ready") throw new Error(JSON.stringify(result))
  expect(result.files).toHaveLength(1)
  expect(result.files[0]?.sha256).toBe(hash)
  expect(result.files[0]?.content).toBe(new TextDecoder().decode(raw))
  expect(result.effects?.remote_writes).toBe("none")
}

test("public SDK rebuilt selections give scalar and batch lazy resources new fixed refs while old refs retain their owner", async () => {
  await setup(async ({ source, input, options, other }) => {
    const batchStore = await other("rebuilt-batch")
    expect(await readResources(input, { ...options, offline: true })).toMatchObject({
      status: "failed",
      error: { code: "SNAPSHOT_MISSING" },
    })
    ready(await readResources(input, options))
    ready(await readResources(batchStore.input, batchStore.options))
    await idle(source)
    const rebuilt = currentId(900)
    source.notion.main = {
      ...structuredClone(source.notion.main),
      id: rebuilt,
    }
    source.notion.skills = [structuredClone(source.notion.main)]
    source.notion.bodies[rebuilt] = source.notion.bodies[skillPage]
    for (const file of source.notion.files) file.properties.Skill.relation = [{ id: rebuilt }]
    source.notion.files[0].id = currentId(901)
    for (const record of source.notion.records) record.properties.Skill.relation = [{ id: rebuilt }]
    source.setPhase("rebuilt")
    for (const [mode, context] of [
      ["scalar", { input, options }],
      ["batch", batchStore],
    ] as const) {
      const previous = await listSkill(context.input.refs[0]!, context.options)
      const current = await readSkill(rebuilt, {
        ...context.options,
        refresh: true,
      })
      expect(current.record.id).toBe(previous.record.id)
      expect(current.version_id).not.toBe(previous.version_id)
      expect(current.snapshot_id).not.toBe(previous.snapshot_id)
      const directory = new URL(current.ref)
      directory.pathname = "/"
      directory.searchParams.delete("file_id")
      const listing = await listSkill(directory.toString(), context.options)
      expect(listing.record.locator).toEqual(current.record.locator)
      const selected = listing.files.find((file) => file.path === "scripts/read-only.sh")!
      expect(selected.ref).not.toBe(context.input.refs[0])
      await expect(
        readFile(
          join(
            context.options.env.NTN_SKILLS_HOME,
            artifactFileKey(current.snapshot_id, "scripts/read-only.sh"),
          ),
        ),
      ).rejects.toMatchObject({ code: "ENOENT" })
      if (mode === "scalar") {
        const result = await readSkill(selected.ref, context.options)
        expect(result.record.locator).toEqual(current.record.locator)
        expect("content" in result && result.content).toBe(new TextDecoder().decode(raw))
      } else {
        const result = await readResources(
          { ...context.input, refs: [selected.ref] },
          context.options,
        )
        ready(result)
        if (result.status !== "ready") throw new Error(JSON.stringify(result))
        expect(result.manifest.record.locator).toEqual(current.record.locator)
      }
      await idle(source)
      const calls = source.requests.length
      const old = await readSkill(context.input.refs[0]!, {
        ...context.options,
        offline: true,
      })
      expect(old.record.locator).toEqual(previous.record.locator)
      expect(old.record.locator).not.toEqual(current.record.locator)
      expect(source.requests).toHaveLength(calls)
    }
    expect(
      source.requests.filter(
        (request: { phase: string; path: string }) =>
          request.phase === "rebuilt" && request.path === `/v1/pages/${skillPage}`,
      ),
    ).toEqual([])
    expect(
      source.requests.filter(
        (request: { method: string; path: string }) =>
          request.method !== "GET" && !request.path.endsWith("/query"),
      ),
    ).toEqual([])
  })
})

test("public SDK retains fixed failure details and rejects handoff until the exact artifact entry is restored", async () => {
  await setup(async ({ source, input, options }) => {
    const directory = new URL(input.refs[0]!)
    directory.pathname = "/"
    directory.searchParams.delete("file_id")
    const listing = await listSkill(directory.toString(), options)
    const main = listing.files.find((file) => file.path === listing.entrypoint)
    if (main === undefined) throw new Error("The public inventory lost its main")
    const selected = await readSkill(main.ref, options)
    const offline = await readResources(input, { ...options, offline: true })
    expect(offline).toMatchObject({
      status: "failed",
      error: {
        code: "SNAPSHOT_MISSING",
        details: {
          phase: "fixed_acquisition",
          reason: "offline",
          snapshot_id: selected.snapshot_id,
          target: selected.record.id,
          paths: ["scripts/read-only.sh"],
          next: "retry_online",
        },
      },
    })
    expect(await decodeResourceReadResult(offline, input)).toEqual(offline)
    const object = join(
      options.env.NTN_SKILLS_HOME,
      artifactFileKey(selected.snapshot_id, main.path),
    )
    await rename(object, `${object}.retained-by-test`)
    source.notion.bodies[skillPage] =
      "The newer current body must not replace this fixed selection."
    const details = {
      phase: "fixed_object",
      reason: "objects_missing",
      snapshot_id: selected.snapshot_id,
      target: selected.record.id,
      paths: [listing.entrypoint],
      next: "reselect_current",
      effects: {
        version: 1,
        remote_writes: "none",
        author_content: "unchanged",
      },
    }
    await expect(readSkill(main.ref, options)).rejects.toBeInstanceOf(SkillsError)
    await expect(readSkill(main.ref, options)).rejects.toMatchObject({
      code: "SNAPSHOT_MISSING",
      details,
    })
    const prepared = await consume({ version: 2, targets: [main.ref], purpose: "inspect" }, options)
    expect(prepared).toMatchObject({
      status: "failed",
      error: { code: "SNAPSHOT_MISSING", details },
    })
    expect(await decodeConsumeResult(prepared)).toEqual(prepared)
    expect(await readResources(input, options)).toMatchObject({
      status: "failed",
      error: { code: "SNAPSHOT_MISSING" },
    })
    await rename(`${object}.retained-by-test`, object)
    ready(await readResources(input, options))
    await idle(source)
    expect(
      source.requests.filter(
        (request: { phase: string; path: string }) =>
          request.phase === "read" && request.path.endsWith("/markdown"),
      ),
    ).toEqual([])
    expect(
      source.requests.filter(
        (request: { method: string; path: string }) =>
          request.method !== "GET" && !request.path.endsWith("/query"),
      ),
    ).toEqual([])
  })
})

test("public SDK binds complete pins to the selected credential across rejection, clear and restore", async () => {
  await setup(async ({ source, input, options }) => {
    ready(await readResources(input, options))
    const directory = new URL(input.refs[0]!)
    directory.pathname = "/"
    directory.searchParams.delete("file_id")
    const listing = await listSkill(directory.toString(), options)
    const main = listing.files.find((file) => file.path === listing.entrypoint)!
    const original = await readSkill(main.ref, { ...options, offline: true })
    if (!("content" in original)) throw new Error("Expected the native main body")
    const other = {
      ...options,
      env: { ...options.env, NOTION_API_TOKEN: "other-controlled-credential" },
    }
    const fixedRefused = async (selected: typeof options, code: string) => {
      const before = source.requests.length
      for (const offline of [false, true]) {
        const selectedOptions = { ...selected, offline }
        const expectedCode = code
        for (const ref of [main.ref, input.refs[0]!])
          await expect(readSkill(ref, selectedOptions)).rejects.toMatchObject({
            code: expectedCode,
          })
        await expect(listSkill(directory.toString(), selectedOptions)).rejects.toMatchObject({
          code: expectedCode,
        })
        const batch = await readResources(input, selectedOptions)
        expect(batch).toMatchObject({
          status: "failed",
          error: { code: expectedCode },
        })
        expect("files" in batch).toBe(false)
        expect(await decodeResourceReadResult(batch, input)).toEqual(batch)
      }
      expect(source.requests).toHaveLength(before)
    }
    const prepare = (selected: typeof options, purpose: "inspect" | "use", offline = true) =>
      consume(
        {
          version: 2,
          targets: [main.ref],
          purpose,
          freshness: { policy: offline ? "offline" : "default" },
        },
        selected,
      )

    // The complete native body and resource already exist in this real Store.
    // Fixed reads select their exact local credential scope before considering missing-byte work.
    await fixedRefused(other, "CACHE_SCOPE_UNAVAILABLE")
    await fixedRefused(
      {
        ...options,
        env: { ...options.env, NOTION_API_BASE_URL: "http://127.0.0.1:1" },
      },
      "CACHE_SCOPE_UNAVAILABLE",
    )
    await expect(readSkill(skillPage, { ...other, refresh: true })).rejects.toMatchObject({
      code: "SERVICE_SCOPE_MISMATCH",
    })
    await restartConsumer(source, other.env)
    source.setPhase("credential-b-denied", { denyAuthentication: true })
    await expect(readSkill(skillPage, { ...other, refresh: true })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    })
    expect(source.requests.some((row: { status: number }) => row.status === 401)).toBe(true)
    for (const retired of [false, true]) {
      if (retired) {
        const cleared = await Effect.runPromise(
          clearCache(undefined, { all: true }).pipe(
            Effect.provide(nodeRuntime(process.cwd()).live),
            Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(other.env))),
            Effect.scoped,
          ),
        )
        expect(cleared.entries.some((key) => key.startsWith("cache/identities/"))).toBe(false)
        expect(cleared.retired.some((entry) => entry.key.startsWith("cache/identities/"))).toBe(
          false,
        )
      }
      await fixedRefused(other, "CACHE_SCOPE_UNAVAILABLE")
      for (const purpose of ["inspect", "use"] as const) {
        const before = source.requests.length
        const offline = await prepare(other, purpose)
        expect(offline).toMatchObject({
          status: "failed",
          error: { code: "CACHE_SCOPE_UNAVAILABLE" },
        })
        expect("preparation" in offline).toBe(false)
        expect(source.requests).toHaveLength(before)
        expect(await prepare(other, purpose, false)).toMatchObject({
          status: "failed",
          error: { code: "AUTH_REQUIRED" },
        })
      }
      // B's actual rejection never becomes a denial of A. Clear preserves the
      // credential association, not disposable current/body freshness.
      const before = source.requests.length
      expect(await readSkill(main.ref, { ...options, offline: true })).toMatchObject({
        content: original.content,
        snapshot_id: original.snapshot_id,
        version_id: original.version_id,
        scope: original.scope,
      })
      ready(await readResources(input, { ...options, offline: true }))
      for (const purpose of ["inspect", "use"] as const)
        expect(await prepare(options, purpose)).toMatchObject({
          status: "ready",
        })
      expect(source.requests).toHaveLength(before)
    }

    // A different successfully authenticated credential still cannot read A's
    // selection, even when this controlled service reports the same principal.
    source.setPhase("credential-b-granted", { denyAuthentication: false })
    const second = await readSkill(skillPage, { ...other, refresh: true })
    expect(second.scope).not.toBe(original.scope)
    await fixedRefused(other, "SNAPSHOT_SCOPE_MISMATCH")
    const beforeOtherPrepare = source.requests.length
    for (const purpose of ["inspect", "use"] as const) {
      const prepared = await prepare(other, purpose)
      expect(prepared).toMatchObject({
        status: "failed",
        error: { code: "SNAPSHOT_SCOPE_MISMATCH" },
      })
      expect("preparation" in prepared).toBe(false)
    }
    expect(source.requests).toHaveLength(beforeOtherPrepare)

    // A real rejection of A remains authoritative until fresh A validation.
    await restartConsumer(source, options.env)
    source.setPhase("credential-a-denied", { denyAuthentication: true })
    await expect(readSkill(skillPage, { ...options, refresh: true })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    })
    await fixedRefused(options, "AUTH_REQUIRED")
    source.setPhase("credential-a-restored", { denyAuthentication: false })
    await readSkill(skillPage, { ...options, refresh: true })
    const before = source.requests.length
    expect(await readSkill(main.ref, { ...options, offline: true })).toMatchObject({
      content: original.content,
      snapshot_id: original.snapshot_id,
      version_id: original.version_id,
      scope: original.scope,
    })
    ready(await readResources(input, { ...options, offline: true }))
    expect(source.requests).toHaveLength(before)
    expect(source.requests.some((row: { semantic_write: boolean }) => row.semantic_write)).toBe(
      false,
    )
  })
})

test("public SDK fixed scope checks preserve the actual SQLite identity-read failure", async () => {
  await setup(async ({ source, input, options }) => {
    ready(await readResources(input, options))
    const directory = new URL(input.refs[0]!)
    directory.pathname = "/"
    directory.searchParams.delete("file_id")
    const database = new DatabaseSync(join(options.env.NTN_SKILLS_HOME, "state.sqlite"))
    try {
      // Only this test Store is changed. Its fixed manifests and objects remain
      // readable; the real SQLite identity query must expose its original cause.
      database.exec("ALTER TABLE identities RENAME TO t05_unavailable_identities")
      const before = source.requests.length
      const original = await Effect.runPromise(
        locallySelectedScope().pipe(
          Effect.provide(nodeRuntime(process.cwd()).live),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(options.env))),
          Effect.scoped,
          Effect.result,
        ),
      )
      expect(original._tag).toBe("Failure")
      if (original._tag !== "Failure") throw new Error("Expected the actual SQLite query error")
      if (!(original.failure instanceof SkillsError)) throw original.failure
      expect(original.failure).toMatchObject({
        code: "STATE_CONFIG_ERROR",
        details: { phase: "sqlite_state" },
      })
      await expect(listSkill(directory.toString(), options)).rejects.toEqual(original.failure)
      await expect(readSkill(input.refs[0]!, options)).rejects.toMatchObject({
        code: original.failure.code,
        message: original.failure.message,
        details: original.failure.details,
      })
      expect(source.requests).toHaveLength(before)
    } finally {
      database.exec("ALTER TABLE t05_unavailable_identities RENAME TO identities")
      database.close()
    }
    const before = source.requests.length
    ready(await readResources(input, { ...options, offline: true }))
    expect(source.requests).toHaveLength(before)
  })
})

for (const code of ["ACCESS_DENIED", "AUTH_REQUIRED"] as const)
  test(`public SDK retains observed ${code} across offline reads and cache retirement`, async () => {
    await setup(async ({ source, input, options }) => {
      ready(await readResources(input, options))
      const directory = new URL(input.refs[0]!)
      directory.pathname = "/"
      directory.searchParams.delete("file_id")
      const listing = await listSkill(directory.toString(), options)
      const main = listing.files.find((file) => file.path === listing.entrypoint)
      if (main === undefined) throw new Error("Expected the actual fixed main reference")
      await idle(source)
      source.setPhase(
        "denied",
        code === "ACCESS_DENIED" ? { denyCurrent: true } : { denyAuthentication: true },
      )
      await expect(readSkill(skillPage, { ...options, refresh: true })).rejects.toMatchObject({
        code,
      })
      await idle(source)
      const observed = source.requests.length
      // Plain current and fixed refs share the same known-denial guard. An
      // offline read cannot downgrade that observation to a stale success.
      await expect(readSkill(skillPage, { ...options, offline: true })).rejects.toMatchObject({
        code,
      })
      expect(source.requests).toHaveLength(observed)
      for (const retired of [false, true]) {
        if (retired)
          await Effect.runPromise(
            clearCache(undefined, { all: true }).pipe(
              Effect.provide(nodeRuntime(process.cwd()).live),
              Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(options.env))),
              Effect.scoped,
            ),
          )
        for (const offline of [true, false]) {
          const before = source.requests.length
          const deniedOptions = { ...options, offline }
          for (const ref of [main.ref, input.refs[0]!])
            await expect(readSkill(ref, deniedOptions)).rejects.toMatchObject({
              code,
            })
          const batch = await readResources(input, deniedOptions)
          expect(batch).toMatchObject({ status: "failed", error: { code } })
          expect("files" in batch).toBe(false)
          expect(await decodeResourceReadResult(batch, input)).toEqual(batch)
          for (const purpose of ["inspect", "use"] as const) {
            const prepared = await consume(
              {
                version: 2,
                targets: [main.ref],
                purpose,
                freshness: { policy: offline ? "offline" : "default" },
              },
              options,
            )
            // All-clear retains the credential binding and the exact denial;
            // offline preparation cannot hide it behind a missing scope.
            expect(prepared).toMatchObject({
              status: "failed",
              error: { code },
            })
            expect("preparation" in prepared).toBe(false)
            expect(await decodeConsumeResult(prepared)).toEqual(prepared)
          }
          expect(source.requests).toHaveLength(before)
        }
      }
      expect(
        source.requests.filter(
          (request: { status: number }) =>
            request.status === (code === "ACCESS_DENIED" ? 403 : 401),
        ).length,
      ).toBeGreaterThan(0)
    })
  })

test("public SDK reports the retired cache generation when clear races a current body read", async () => {
  await setup(async ({ source, input, options }) => {
    const listing = await listSkill(input.refs[0]!, options)
    const hold = source.holdNext({
      method: "GET",
      path: `/v1/pages/${skillPage}/markdown`,
    })
    const pending = consume(
      {
        version: 2,
        targets: [skillPage],
        purpose: "inspect",
        freshness: { policy: "refresh" },
      },
      options,
    )
    await Promise.race([
      hold.reached,
      pending.then((result) => {
        throw new Error(
          `Current preparation ended before its body barrier: ${JSON.stringify(result)}`,
        )
      }),
    ])
    try {
      const retired = await Effect.runPromise(
        clearCache(undefined, { all: true }).pipe(
          Effect.provide(nodeRuntime(process.cwd()).live),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(options.env))),
          Effect.scoped,
        ),
      )
      expect(
        retired.entries.some((key) =>
          key.endsWith(`/${encodeURIComponent(listing.record.id)}/.fence`),
        ),
      ).toBe(true)
    } finally {
      hold.release()
    }
    const result = await pending
    expect(result).toMatchObject({
      status: "failed",
      error: {
        code: "CACHE_INVALIDATED",
        details: {
          phase: "cache_publication",
          record_identity: listing.record.id,
          scope: expect.stringMatching(/^[a-f0-9]{64}$/u),
          cache_key: expect.stringContaining("cache/current-native-bodies/"),
          effects: {
            version: 1,
            remote_writes: "none",
            author_content: "unchanged",
          },
        },
      },
    })
    if (result.status !== "failed") throw new Error("Retired work was returned as ready")
    expect(await decodeConsumeResult(result)).toEqual(result)
    const details = property(result.error.details)
    if (typeof details.generation !== "number" || typeof details.retired_through !== "number")
      throw new Error("The SDK lost the causal cache fence")
    expect(details.retired_through).toBeGreaterThanOrEqual(details.generation)
    const current = await readSkill(skillPage, { ...options, refresh: true })
    expect(current.source).toBe("notion")
    await idle(source)
    expect(
      source.requests.filter(
        (request: { method: string; path: string }) =>
          request.method !== "GET" && !request.path.endsWith("/query"),
      ),
    ).toEqual([])
  })
})

async function processConsumer(root: string, options: ReturnType<typeof sdkOptions>) {
  let serial = 0
  const sdk = new URL("../../cli/src/sdk.ts", import.meta.url).pathname
  const workerSource = join(root, "selection-worker.ts"),
    worker = join(root, "selection-worker.mjs")
  await writeFile(
    workerSource,
    `import {readFile} from 'node:fs/promises';
  import {consume} from ${JSON.stringify(sdk)};
  import {Effect,ConfigProvider} from ${JSON.stringify(fileURLToPath(import.meta.resolve("effect")))};
  import {clearCache} from ${JSON.stringify(new URL("../src/cache.ts", import.meta.url).pathname)};
  import {nodeRuntime} from ${JSON.stringify(new URL("../../cli/src/runtime.ts", import.meta.url).pathname)};
  const request=JSON.parse(await readFile(process.argv[2],'utf8'));
  const result=request.clear
  ? await Effect.runPromise(clearCache(undefined,{all:true}).pipe(Effect.provide(nodeRuntime(process.cwd()).live),Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(request.options.env))),Effect.scoped))
  : await consume(request.input,request.options);
  console.log(JSON.stringify(result));`,
  )
  const build = spawnSync(
    "bun",
    ["build", workerSource, "--target=node", "--format=esm", "--outfile", worker],
    { encoding: "utf8" },
  )
  expect(build.status, build.stderr).toBe(0)
  return async (input: unknown, clear = false, selectedOptions = options) => {
    const requestFile = join(root, `selection-${serial++}.json`)
    await writeFile(requestFile, JSON.stringify({ input, options: selectedOptions, clear }))
    const child = spawn(process.execPath, [worker, requestFile], {
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = "",
      stderr = ""
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk
    })
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk
    })
    const exit = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject)
      child.once("close", resolve)
    })
    await writeFile(requestFile + ".stdout", stdout)
    await writeFile(requestFile + ".stderr", stderr)
    await writeFile(
      requestFile + ".process.json",
      JSON.stringify({
        pid: child.pid,
        exit_code: exit,
        entry: worker,
        request: requestFile,
      }),
    )
    expect(exit, stderr).toBe(0)
    return JSON.parse(stdout) as Awaited<ReturnType<typeof consume>>
  }
}

function readyConsumption(result: Awaited<ReturnType<typeof consume>>) {
  expect(result.status, JSON.stringify(result)).toBe("ready")
  if (result.status !== "ready") throw new Error("Expected a complete public consumption")
  return result
}

function currentObservations(options: ReturnType<typeof sdkOptions>) {
  const database = new DatabaseSync(join(options.env.NTN_SKILLS_HOME, "state.sqlite"))
  try {
    return database
      .prepare(
        "SELECT id, generation, validated_at, snapshot_id, payload FROM observations ORDER BY id",
      )
      .all()
  } finally {
    database.close()
  }
}

function ageCurrentObservations(options: ReturnType<typeof sdkOptions>, ageMs: number) {
  const database = new DatabaseSync(join(options.env.NTN_SKILLS_HOME, "state.sqlite"))
  try {
    const validatedAt = Date.now() - ageMs
    const observations = database
      .prepare("SELECT id, payload FROM observations WHERE snapshot_id IS NOT NULL")
      .all()
    expect(observations.length).toBeGreaterThan(0)
    const update = database.prepare(
      "UPDATE observations SET validated_at = ?, payload = ? WHERE id = ?",
    )
    for (const observation of observations) {
      if (typeof observation.payload !== "string") throw new Error("Expected a stored observation")
      const payload = JSON.parse(observation.payload)
      update.run(
        validatedAt,
        JSON.stringify({ ...payload, validated_at: validatedAt }),
        observation.id!,
      )
    }
    return validatedAt
  } finally {
    database.close()
  }
}

const fiveMinuteUse = {
  version: 2 as const,
  targets: [skillPage],
  purpose: "use" as const,
  freshness: { policy: "max_age" as const, max_age_ms: 300_000 },
}

test("public SDK reuses complete five-minute online graphs across independent processes with zero HTTP", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "sdk-hot-graph-"))
  const source = await startSdkSourceFixture(
    await sample(undefined, true),
    join(root, "requests.jsonl"),
  )
  const options = sdkOptions(source, root, "shared")
  await source.startConsumer(options.env)
  try {
    const invoke = await processConsumer(root, options)
    const cold = readyConsumption(await invoke(fiveMinuteUse))
    expect(cold.preparation.session_bindings).toHaveLength(2)
    expect(cold.preparation.required).toHaveLength(1)
    expect(
      source.requests.filter((row: { path: string }) => row.path === "/v1/users/me"),
    ).toHaveLength(1)
    const observations = currentObservations(options)
    const originalNodes = cold.preparation.nodes.filter((node) => node.state === "prepared")
    expect(originalNodes).toHaveLength(2)
    source.setPhase("warm")
    const before = source.requests.length
    // Every invocation is a new Node process and a new SDK runtime, with no
    // sessionBindings. Only the actual shared SQLite Store can carry this hit.
    for (const [purpose, target] of [
      ["use", skillPage],
      ["use", `skill://demo/SKILL.md?library=${library.library_id}`],
      ["inspect", `skill://demo/SKILL.md?library=${library.library_id}`],
    ] as const) {
      const warm = readyConsumption(await invoke({ ...fiveMinuteUse, purpose, targets: [target] }))
      const expectedNodes =
        purpose === "use"
          ? originalNodes
          : originalNodes.filter((node) => node.roles.includes("root"))
      expect(warm.preparation.session_bindings).toEqual(expectedNodes.map((node) => node.binding))
      const nodes = warm.preparation.nodes.filter((node) => node.state === "prepared")
      expect(nodes.map((node) => node.content)).toEqual(expectedNodes.map((node) => node.content))
      expect(nodes.map((node) => node.source)).toEqual(expectedNodes.map(() => "local_cache"))
      expect(nodes.map((node) => node.freshness?.validated_at)).toEqual(
        expectedNodes.map((node) => node.freshness?.validated_at),
      )
      if (purpose === "inspect") expect(warm.preparation.required_closure).toEqual([])
      for (const node of nodes) expect(node.freshness).toMatchObject({ max_age_ms: 300_000 })
      expect(source.requests).toHaveLength(before)
      // Cache reuse is not a fresh authorization observation or a sliding TTL.
      expect(currentObservations(options)).toEqual(observations)
    }
    expect(source.unexpected).toEqual([])
    noConsumerWrites(source)
  } finally {
    await source.close()
    console.info(JSON.stringify({ publicSdkHotGraphEvidence: root }))
  }
})

test.each([false, true])(
  "public SDK repeated native refresh preserves the immutable manifest proof for the next process (Required metadata changes: %s)",
  async (changeRequiredMetadata) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "sdk-native-repeat-refresh-"))
    const source = await startSdkSourceFixture(
      await sample(undefined, changeRequiredMetadata),
      join(root, "requests.jsonl"),
    )
    const options = sdkOptions(source, root, "shared")
    await source.startConsumer(options.env)
    const refresh = { ...fiveMinuteUse, freshness: { policy: "refresh" } }
    try {
      const invoke = await processConsumer(root, options)
      const first = readyConsumption(await invoke(refresh))
      const rootId = first.preparation.roots[0]!.id
      const binding = first.preparation.session_bindings.find(
        (value) => value.record.id === rootId,
      )!
      const snapshotId = binding.snapshot_id
      const snapshotPath = join(options.env.NTN_SKILLS_HOME, artifactManifestKey(snapshotId))
      const originalManifest = await readFile(snapshotPath)
      await expect(
        readFile(
          join(options.env.NTN_SKILLS_HOME, artifactFileKey(snapshotId, "scripts/read-only.sh")),
        ),
      ).rejects.toMatchObject({ code: "ENOENT" })
      if (changeRequiredMetadata) {
        const child = source.notion.skills.find((row: { id: string }) => row.id === currentId(902))
        child.properties.Name.title[0].plain_text = "Current Required name"
        child.last_edited_time = "2026-11-18T00:01:00.000Z"
      }
      source.setPhase("second-refresh")
      const refreshed = readyConsumption(await invoke(refresh))
      expect(
        refreshed.preparation.session_bindings.find((value) => value.record.id === rootId),
      ).toEqual(binding)
      if (!changeRequiredMetadata)
        expect(refreshed.preparation.session_bindings).toEqual(first.preparation.session_bindings)
      const firstNode = first.preparation.nodes
        .filter((node) => node.state === "prepared")
        .find((node) => node.id === rootId)!
      const refreshedNode = refreshed.preparation.nodes
        .filter((node) => node.state === "prepared")
        .find((node) => node.id === rootId)!
      expect(Date.parse(refreshedNode.freshness!.validated_at!)).toBeGreaterThan(
        Date.parse(firstNode.freshness!.validated_at!),
      )
      expect(await readFile(snapshotPath)).toEqual(originalManifest)
      const observations = currentObservations(options)
      const database = new DatabaseSync(join(options.env.NTN_SKILLS_HOME, "state.sqlite"), {
        readOnly: true,
      })
      let retained: unknown
      try {
        const proof = database
          .prepare("SELECT payload FROM shared_local_records WHERE key = ?")
          .get(
            `cache/shared-current-tree-validation/${refreshed.preparation.scope}/${binding.snapshot_id}.json`,
          )
        if (typeof proof?.payload !== "string")
          throw new Error("Missing persisted immutable manifest proof")
        retained = {
          manifest: JSON.parse((await readFile(snapshotPath)).toString()),
          proof: JSON.parse(proof.payload),
          observations,
        }
      } finally {
        database.close()
      }
      await writeFile(join(root, "before-warm.json"), JSON.stringify(retained, null, 2))
      if (changeRequiredMetadata) {
        const observation = observations
          .map((row) => JSON.parse(String(row.payload)))
          .find((value) => value.record_identity === rootId)
        expect(observation.current_snapshot.required[0].metadata.name).toBe("Current Required name")
        expect(JSON.parse(originalManifest.toString()).required[0].metadata.name).not.toBe(
          "Current Required name",
        )
      }
      source.setPhase("warm")
      const before = source.requests.length
      const warm = readyConsumption(await invoke(fiveMinuteUse))
      const processes = await Promise.all(
        [0, 1, 2].map(async (serial) =>
          JSON.parse(await readFile(join(root, `selection-${serial}.json.process.json`), "utf8")),
        ),
      )
      await writeFile(
        join(root, "repeat-refresh.json"),
        JSON.stringify(
          {
            processes,
            requests_before_warm: before,
            warm_requests: source.requests.slice(before),
            first,
            refreshed,
            warm,
          },
          null,
          2,
        ),
      )
      expect(new Set(processes.map((row) => row.pid)).size).toBe(3)
      expect(processes.every((row) => row.exit_code === 0)).toBe(true)
      expect(source.requests).toHaveLength(before)
      expect(warm.preparation.session_bindings).toEqual(refreshed.preparation.session_bindings)
      if (changeRequiredMetadata) {
        const warmRoot = warm.preparation.nodes
          .filter((node) => node.state === "prepared")
          .find((node) => node.id === rootId)!
        expect(warmRoot.required[0]?.name).toBe("Current Required name")
      }
      expect(
        warm.preparation.nodes
          .filter((node) => node.state === "prepared")
          .map((node) => ({
            content: node.content,
            source: node.source,
            validated_at: node.freshness?.validated_at,
          })),
      ).toEqual(
        refreshed.preparation.nodes
          .filter((node) => node.state === "prepared")
          .map((node) => ({
            content: node.content,
            source: "local_cache",
            validated_at: node.freshness?.validated_at,
          })),
      )
      expect(currentObservations(options)).toEqual(observations)
      const state = property(retained),
        proof = property(state.proof)
      expect(proof.manifest_sha256).toBe(
        createHash("sha256").update(canonicalSharedJson(state.manifest)).digest("hex"),
      )
      expect(proof.verified_paths).toEqual(["SKILL.md"])
      expect(await readFile(snapshotPath)).toEqual(originalManifest)
      await expect(
        readFile(
          join(options.env.NTN_SKILLS_HOME, artifactFileKey(snapshotId, "scripts/read-only.sh")),
        ),
      ).rejects.toMatchObject({ code: "ENOENT" })
      expect(source.unexpected).toEqual([])
      noConsumerWrites(source)
    } finally {
      await source.close()
      console.info(JSON.stringify({ publicSdkRepeatedNativeRefreshEvidence: root }))
    }
  },
)

test("public SDK default one-hour freshness reuses a thirty-minute graph and revalidates at expiry", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "sdk-default-hour-"))
  const source = await startSdkSourceFixture(
    await sample(undefined, true),
    join(root, "requests.jsonl"),
  )
  const options = sdkOptions(source, root, "shared")
  await source.startConsumer(options.env)
  const input = { ...fiveMinuteUse, freshness: { policy: "default" } }
  try {
    const invoke = await processConsumer(root, options)
    const cold = readyConsumption(await invoke(input))
    const originalNodes = cold.preparation.nodes.filter((node) => node.state === "prepared")
    expect(originalNodes).toHaveLength(2)
    for (const node of originalNodes)
      expect(node.freshness).toMatchObject({
        max_age_ms: 3_600_000,
        current_eligibility_max_age_ms: 3_600_000,
        full_body_max_age_ms: 86_400_000,
        policy_source: "product",
      })
    // This Store has no local policy or Profile override. Preserve the complete
    // content and move only its current observations into the default window.
    const validatedAt = ageCurrentObservations(options, 1_800_000)
    const retained = currentObservations(options)
    const beforeWarm = source.requests.length
    source.setPhase("default-half-hour")
    const warm = readyConsumption(await invoke(input))
    expect(warm.preparation.session_bindings).toEqual(cold.preparation.session_bindings)
    const nodes = warm.preparation.nodes.filter((node) => node.state === "prepared")
    expect(nodes.map((node) => node.content)).toEqual(originalNodes.map((node) => node.content))
    for (const node of nodes) {
      expect(node.source).toBe("local_cache")
      expect(node.freshness).toMatchObject({
        policy: "default",
        max_age_ms: 3_600_000,
        current_eligibility_max_age_ms: 3_600_000,
        policy_source: "product",
        validated_at: new Date(validatedAt).toISOString(),
        stale: false,
      })
      expect(node.freshness?.age_ms).toBeGreaterThanOrEqual(1_800_000)
      expect(node.freshness?.age_ms).toBeLessThan(3_600_000)
    }
    expect(source.requests).toHaveLength(beforeWarm)
    expect(currentObservations(options)).toEqual(retained)

    const expiredAt = ageCurrentObservations(options, 3_600_000)
    const beforeExpired = source.requests.length
    source.setPhase("default-hour-expired")
    const expired = readyConsumption(await invoke(input))
    expect(expired.preparation.session_bindings).toEqual(cold.preparation.session_bindings)
    const refreshed = expired.preparation.nodes.filter((node) => node.state === "prepared")
    expect(refreshed.map((node) => node.content)).toEqual(originalNodes.map((node) => node.content))
    for (const node of refreshed) {
      expect(node.source).toBe("notion")
      expect(node.freshness?.validated_at).not.toBe(new Date(expiredAt).toISOString())
    }
    const requests = source.requests.slice(beforeExpired)
    expect(requests.filter((row: { path: string }) => row.path === "/v1/users/me")).toHaveLength(1)
    for (const page of [skillPage, currentId(902)])
      expect(requests.some((row: { path: string }) => row.path === `/v1/pages/${page}`)).toBe(true)
    // An unchanged main body retains its independent twenty-four-hour deadline.
    expect(requests.filter((row: { path: string }) => row.path.endsWith("/markdown"))).toHaveLength(
      0,
    )
    expect(source.unexpected).toEqual([])
    noConsumerWrites(source)
  } finally {
    await source.close()
    console.info(JSON.stringify({ publicSdkDefaultHourEvidence: root }))
  }
})

test("public SDK online graph cache still authenticates expired, forced, missing and foreign-credential reads", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "sdk-hot-boundaries-"))
  const source = await startSdkSourceFixture(await sample(), join(root, "requests.jsonl"))
  const options = sdkOptions(source, root, "shared")
  await source.startConsumer(options.env)
  try {
    const invoke = await processConsumer(root, options)
    const cold = readyConsumption(await invoke(fiveMinuteUse))
    const expectedContent = cold.preparation.nodes
      .filter((node) => node.state === "prepared")
      .map((node) => node.content)
    for (const freshness of [{ policy: "refresh" }, { policy: "max_age", max_age_ms: 0 }]) {
      const before = source.requests.length
      const forced = readyConsumption(await invoke({ ...fiveMinuteUse, freshness }))
      expect(forced.preparation.session_bindings).toEqual(cold.preparation.session_bindings)
      expect(
        source.requests
          .slice(before)
          .filter((row: { path: string }) => row.path === "/v1/users/me"),
      ).toHaveLength(1)
      expect(
        source.requests
          .slice(before)
          .some((row: { path: string }) => row.path.endsWith("/markdown")),
      ).toBe(true)
    }
    // Move only this fixture's persisted current observations past the unchanged
    // five-minute policy; immutable bytes and their full-body deadline remain.
    ageCurrentObservations(options, 300_001)
    const beforeExpired = source.requests.length
    const expired = readyConsumption(await invoke(fiveMinuteUse))
    expect(expired.preparation.nodes[0]).toMatchObject({ source: "notion" })
    expect(
      source.requests
        .slice(beforeExpired)
        .filter((row: { path: string }) => row.path === "/v1/users/me"),
    ).toHaveLength(1)
    expect(
      source.requests
        .slice(beforeExpired)
        .some((row: { path: string }) => row.path === `/v1/pages/${skillPage}`),
    ).toBe(true)
    const binding = expired.preparation.session_bindings[0]!
    const object = join(
      options.env.NTN_SKILLS_HOME,
      artifactFileKey(binding.snapshot_id, binding.record.entrypoint),
    )
    await rename(object, `${object}.retained-by-hot-cache-test`)
    const beforeMissing = source.requests.length
    const missing = readyConsumption(await invoke(fiveMinuteUse))
    expect(
      missing.preparation.nodes
        .filter((node) => node.state === "prepared")
        .map((node) => node.content),
    ).toEqual(expectedContent)
    expect(source.requests.length).toBeGreaterThan(beforeMissing)
    expect(await readFile(object, "utf8")).toBe(expectedContent[0])
    const otherOptions = {
      ...options,
      env: {
        ...options.env,
        NOTION_API_TOKEN: "independent-controlled-credential",
      },
    }
    expect(await invoke(fiveMinuteUse, false, otherOptions)).toMatchObject({
      status: "failed",
      error: { code: "SERVICE_SCOPE_MISMATCH" },
    })
    await restartConsumer(source, otherOptions.env)
    const beforeOther = source.requests.length
    const other = readyConsumption(
      await invoke(fiveMinuteUse, false, {
        ...options,
        env: {
          ...options.env,
          NOTION_API_TOKEN: "independent-controlled-credential",
        },
      }),
    )
    expect(other.preparation.scope).not.toBe(cold.preparation.scope)
    expect(
      source.requests
        .slice(beforeOther)
        .filter((row: { path: string }) => row.path === "/v1/users/me"),
    ).toHaveLength(1)
    expect(source.unexpected).toEqual([])
    noConsumerWrites(source)
  } finally {
    await source.close()
    console.info(JSON.stringify({ publicSdkHotGraphBoundaryEvidence: root }))
  }
})

test("public SDK metadata selections survive independent processes and cache clear with exact original bindings", async () => {
  await setup(async ({ source, root, options }) => {
    const invoke = await processConsumer(root, options)
    const inspect = {
      version: 2,
      targets: [skillPage],
      purpose: "inspect",
      freshness: { policy: "refresh" },
    }
    const selections = []
    for (let stage = 0; stage < 4; stage++) {
      if (stage > 0) {
        if (stage === 1) source.notion.main.properties["Default Context"].checkbox = true
        if (stage === 2) source.notion.main.properties.Name.title[0].plain_text = "Second display"
        if (stage === 3)
          source.notion.main.properties.Description = currentRich(
            "description",
            "Third observed description.",
          )
        source.notion.main.last_edited_time = `2026-11-18T00:0${stage}:00.000Z`
        source.notion.skills = [structuredClone(source.notion.main)]
      }
      source.setPhase(`metadata-${stage}`)
      const selected = await invoke(inspect)
      expect(selected.status, JSON.stringify(selected)).toBe("ready")
      if (selected.status !== "ready") throw new Error("Expected complete metadata selection")
      selections.push(selected)
    }
    const bindings = selections.map((selection) => selection.preparation.session_bindings[0]!)
    expect(new Set(bindings.map((binding) => binding.snapshot_id)).size).toBe(4)
    expect(new Set(bindings.map((binding) => binding.version_id)).size).toBe(1)
    expect(new Set(bindings.map((binding) => binding.body_sha256)).size).toBe(1)
    const before = source.requests.length
    await invoke(undefined, true)
    for (const selected of selections) {
      const used = await invoke({
        version: 2,
        targets: [skillPage],
        purpose: "use",
        freshness: { policy: "offline" },
        sessionBindings: selected.preparation.session_bindings,
      })
      expect(used.status, JSON.stringify(used)).toBe("ready")
      if (used.status !== "ready") throw new Error("Expected the original exact selection")
      expect(used.preparation.session_bindings).toEqual(selected.preparation.session_bindings)
      expect(used.entries[0]?.manifest).toEqual(selected.entries[0]?.manifest)
      expect(
        used.preparation.nodes
          .filter((node) => node.state === "prepared")
          .map((node) => node.content),
      ).toEqual(
        selected.preparation.nodes
          .filter((node) => node.state === "prepared")
          .map((node) => node.content),
      )
    }
    expect(source.requests).toHaveLength(before)
    const binding = bindings[1]!
    const forged = await invoke({
      version: 2,
      targets: [skillPage],
      purpose: "use",
      freshness: { policy: "offline" },
      sessionBindings: [
        {
          ...binding,
          record: { ...binding.record, description: "Not the observed record" },
        },
      ],
    })
    expect(forged).toMatchObject({
      status: "failed",
      error: { code: "PREPARE_BINDING_CONFLICT" },
    })
    source.notion.bodies[skillPage] += "\nAn actual author edit changes the content version.\n"
    source.notion.main.last_edited_time = "2026-11-18T00:05:00.000Z"
    source.notion.skills = [structuredClone(source.notion.main)]
    const changed = await invoke(inspect)
    expect(changed.status, JSON.stringify(changed)).toBe("ready")
    if (changed.status !== "ready") throw new Error("Expected changed content")
    expect(changed.preparation.session_bindings[0]?.version_id).not.toBe(binding.version_id)
    const retained = await invoke({
      version: 2,
      targets: [skillPage],
      purpose: "use",
      freshness: { policy: "offline" },
      sessionBindings: selections[1]!.preparation.session_bindings,
    })
    expect(retained.status, JSON.stringify(retained)).toBe("ready")
    if (retained.status !== "ready") throw new Error("Expected retained intermediate selection")
    expect(retained.preparation.session_bindings).toEqual(
      selections[1]!.preparation.session_bindings,
    )
    noConsumerWrites(source)
  })
})

test.each([0, 1200])(
  "two service operation runtimes share only exact immutable bytes, and creator cancellation preserves the survivor (eligibility delay %i ms)",
  async (eligibilityDelayMs) => {
    await setup(
      async ({ source, input, options }) => {
        // Public cancellation now detaches an IPC waiter. This guard belongs to
        // the real service operation Scope: an operation deadline can end its
        // runtime while another admitted operation still needs the same bytes.
        await (await source.startConsumer(options.env)).close()
        const hold = source.holdNext({ method: "POST", path: recordsPath })
        const creator = new AbortController()
        const first = readServiceResources(input, {
          ...options,
          signal: creator.signal,
        })
        await hold.reached
        const eligibility =
          eligibilityDelayMs === 0
            ? undefined
            : source.holdNext({
                method: "POST",
                path: `/v1/data_sources/${library.files.data_source_id}/query`,
              })
        const second = readServiceResources(input, options)
        let release: ReturnType<typeof setTimeout> | undefined
        if (eligibility !== undefined) {
          await eligibility.reached
          release = setTimeout(() => eligibility.release(), eligibilityDelayMs)
        }
        try {
          await joinedEligibility(source, input.budget.timeBudgetMs)
        } finally {
          if (release !== undefined) clearTimeout(release)
          eligibility?.release()
        }
        if (eligibility !== undefined) {
          const completed = await eligibility.closed
          expect(
            Number(BigInt(completed.ended_monotonic_ns) - BigInt(completed.started_monotonic_ns)) /
              1e6,
          ).toBeGreaterThan(1000)
        }
        creator.abort()
        expect((await first).status).toBe("cancelled")
        const creatorClosed = process.hrtime.bigint()
        expect(bodyCalls(source)).toHaveLength(1)
        expect(bodyCalls(source)[0].closed_monotonic_ns).toBeNull()
        hold.release()
        ready(await second)
        await idle(source)
        expect(bodyCalls(source)).toHaveLength(2)
        expect(
          bodyCalls(source).map(
            (row: { body: { start_cursor?: string } }) => row.body.start_cursor ?? null,
          ),
        ).toEqual([null, "offset-0"])
        // The remaining page is acquired after the creator's actual operation
        // Scope has closed. Finishing an already-started response misses this guard.
        expect(BigInt(bodyCalls(source)[1].started_monotonic_ns)).toBeGreaterThan(creatorClosed)
        expect(
          bodyCalls(source).every((row: { terminal: string }) => row.terminal === "finished"),
        ).toBe(true)
      },
      { emptyFirstRecordsPage: true },
    )
  },
)

test("last public waiter cancellation leaves the service-owned acquisition finite and reusable", async () => {
  await setup(async ({ source, input, options, snapshotId }) => {
    const hold = source.holdNext({
      method: "POST",
      path: recordsPath,
      afterHeaders: true,
    })
    const controllers = [new AbortController(), new AbortController()]
    const first = readResources(input, {
      ...options,
      signal: controllers[0]!.signal,
    })
    await hold.reached
    const second = readResources(input, {
      ...options,
      signal: controllers[1]!.signal,
    })
    await joinedEligibility(source, input.budget.timeBudgetMs)
    controllers.forEach((controller) => controller.abort())
    expect((await Promise.all([first, second])).map((result) => result.status)).toEqual([
      "cancelled",
      "cancelled",
    ])
    expect(bodyCalls(source)[0].closed_monotonic_ns).toBeNull()
    hold.release()
    expect((await hold.closed).terminal).toBe("finished")
    await vi.waitFor(
      async () =>
        expect(
          await readFile(
            join(options.env.NTN_SKILLS_HOME, artifactFileKey(snapshotId, "scripts/read-only.sh")),
          ),
        ).toEqual(Buffer.from(raw)),
      { timeout: input.budget.timeBudgetMs },
    )
    ready(await readResources(input, options))
    await idle(source)
    expect(bodyCalls(source)).toHaveLength(1)
  })
})

test.each(["budget", "store"] as const)(
  "public consumers with another %s never join the pending producer",
  async (kind) => {
    await setup(async ({ source, input, options, other }) => {
      source.setPhase("setup-second")
      const separate =
        kind === "store"
          ? await other("second")
          : {
              input: { ...input, budget: { ...input.budget, maxBytes: 1025 } },
              options,
            }
      await idle(source)
      source.setPhase("read")
      const hold = source.holdNext({ method: "POST", path: recordsPath })
      const first = readResources(input, options)
      await hold.reached
      ready(await readResources(separate.input, separate.options))
      expect(bodyCalls(source)).toHaveLength(2)
      hold.release()
      ready(await first)
      await idle(source)
      expect(bodyCalls(source)).toHaveLength(2)
    })
  },
)

test("another credential cannot borrow the authorized pin's pending bytes", async () => {
  await setup(async ({ source, input, options }) => {
    const hold = source.holdNext({ method: "POST", path: recordsPath })
    const first = readResources(input, options)
    await hold.reached
    const denied = await readResources(input, {
      ...options,
      env: { ...options.env, NOTION_API_TOKEN: "other-controlled-credential" },
    })
    expect(denied.status).toBe("failed")
    expect(bodyCalls(source)).toHaveLength(1)
    hold.release()
    ready(await first)
    await idle(source)
    expect(bodyCalls(source)).toHaveLength(1)
  })
})

async function sourceRevisions() {
  const fixture = await currentSourceConsumerFixture()
  // This unrequested Source file changes the complete tree, without replacing
  // the independent Notion-owned resource whose pending bytes are shared.
  const files = [
    {
      path: "references/source.md",
      bytes: new TextEncoder().encode("# Source contribution\n"),
      mode: "100644" as const,
    },
  ]
  await fixture.select(files, "git", "a".repeat(40))
  const first = structuredClone(fixture.source)
  const applying = {
    ...structuredClone(first),
    properties: {
      ...property(first.properties),
      Status: {
        id: library.sources.property_ids.Status,
        type: "select",
        select: { name: "applying" },
      },
      Operation: currentRich(library.sources.property_ids.Operation!, "t14-controlled-operation"),
    },
  }
  await fixture.select(files, "git", "c".repeat(40))
  return { first, applying, second: structuredClone(fixture.source) }
}

async function sourceFact(
  source: Source,
  root: string,
  state: string,
  row: Record<string, unknown>,
) {
  const at = process.hrtime.bigint().toString()
  source.notion.sources = [structuredClone(row)]
  await writeFile(
    join(root, "source-timeline.jsonl"),
    JSON.stringify({
      boundary: "controlled service fact; no management command is claimed",
      state,
      at_monotonic_ns: at,
      row,
    }) + "\n",
    { flag: "a" },
  )
}

async function selectAfterSourceRevision(
  input: Awaited<ReturnType<typeof bootstrap>>["input"],
  options: Awaited<ReturnType<typeof bootstrap>>["options"],
  snapshotId: string,
) {
  const manifest = join(options.env.NTN_SKILLS_HOME, artifactManifestKey(snapshotId))
  const retained = await readFile(manifest)
  const current = await readSkill(skillPage, { ...options, refresh: true })
  expect(current.snapshot_id).not.toBe(snapshotId)
  const directory = new URL(current.ref)
  directory.pathname = "/"
  directory.searchParams.delete("file_id")
  const listing = await listSkill(directory.toString(), options)
  expect(listing.files.map((file) => file.path).sort()).toEqual([
    "SKILL.md",
    "references/source.md",
    "scripts/read-only.sh",
  ])
  const resource = listing.files.find((file) => file.path === "scripts/read-only.sh")
  if (resource === undefined) throw new Error("New Source revision lost the independent resource")
  expect(await readFile(manifest)).toEqual(retained)
  return { ...input, refs: [resource.ref] }
}

function noConsumerWrites(source: Source) {
  expect(source.requests.filter((row: { semantic_write?: boolean }) => row.semantic_write)).toEqual(
    [],
  )
}

test("T14 a new lazy resource request cannot inherit admission after refresh observes Source applying", async () => {
  const revisions = await sourceRevisions()
  await setup(
    async ({ source, root, input, options }) => {
      const hold = source.holdNext({ method: "POST", path: recordsPath })
      const admitted = readResources(input, options)
      await hold.reached
      await sourceFact(source, root, "applying", revisions.applying)
      await expect(readSkill(skillPage, { ...options, refresh: true })).rejects.toMatchObject({
        code: "CURRENT_SOURCE_NOT_READY",
      })
      const before = Number(property(property(await serviceStatus(options)).totals).coalesced)
      let lateResult: Awaited<ReturnType<typeof readResources>> | undefined
      const late = readResources(input, options).then((result) => {
        lateResult = result
        return result
      })
      try {
        // Reach either a fresh rejected admission or the incorrect shared-job
        // join before releasing A. This never relies on a scheduling sleep.
        await vi.waitFor(
          async () => {
            const shared = Number(property(property(await serviceStatus(options)).totals).coalesced)
            expect(lateResult !== undefined || shared > before).toBe(true)
          },
          { timeout: input.budget.timeBudgetMs },
        )
      } finally {
        hold.release()
      }
      expect(await late).toMatchObject({
        status: "failed",
        error: { code: "CURRENT_SOURCE_NOT_READY" },
      })
      ready(await admitted)
      await idle(source)
      expect(bodyCalls(source)).toHaveLength(1)
      noConsumerWrites(source)
    },
    { currentSource: revisions.first },
  )
})

test("T14 shared admitted bytes survive creator cancellation and 429 while a new acquisition observes Source applying", async () => {
  const revisions = await sourceRevisions()
  await setup(
    async ({ source, root, input, options, snapshotId }) => {
      const hold = source.holdNext({ method: "POST", path: recordsPath })
      const creator = new AbortController()
      const first = readResources(input, {
        ...options,
        signal: creator.signal,
      })
      await hold.reached
      const second = readResources(input, options)
      await joinedEligibility(source, input.budget.timeBudgetMs, 4)
      await sourceFact(source, root, "applying", revisions.applying)
      creator.abort()
      expect((await first).status).toBe("cancelled")
      expect(bodyCalls(source)).toHaveLength(1)
      expect(bodyCalls(source)[0].closed_monotonic_ns).toBeNull()
      const denied = await readResources(input, options)
      expect(denied).toMatchObject({
        status: "failed",
        error: { code: "CURRENT_SOURCE_NOT_READY" },
      })
      expect("files" in denied).toBe(false)
      expect(bodyCalls(source)).toHaveLength(1)
      source.rejectNext({
        method: "POST",
        path: recordsPath,
        retryAfterSeconds: 0.1,
      })
      hold.release()
      const survived = await second
      ready(survived)
      if (survived.status !== "ready") throw new Error("The admitted survivor did not finish")
      expect(survived.selection.snapshot_id).toBe(snapshotId)
      await idle(source)
      expect(bodyCalls(source).map((row: { status: number }) => row.status)).toEqual([
        200, 429, 200,
      ])
      expect(
        bodyCalls(source).map(
          (row: { body: { start_cursor?: string } }) => row.body.start_cursor ?? null,
        ),
      ).toEqual([null, "offset-0", "offset-0"])
      // A later management fact does not revoke an acquisition already admitted
      // to exact A bytes. A fresh selection now observes the complete B tree.
      await sourceFact(source, root, "ready-B", revisions.second)
      const next = await selectAfterSourceRevision(input, options, snapshotId)
      const reads = bodyCalls(source).length
      // B's package is a different immutable tree. Its first missing resource
      // still needs current admission before reusing exact acquisition bytes.
      ready(await readResources(next, options))
      expect(bodyCalls(source)).toHaveLength(reads)
      const calls = source.requests.length
      ready(await readResources(next, options))
      ready(await readResources(input, options))
      expect(source.requests).toHaveLength(calls)
      noConsumerWrites(source)
    },
    // This replay needs two admitted byte waiters and one new current
    // admission concurrently. The ordinary service queue/budget test keeps 2.
    {
      currentSource: revisions.first,
      emptyFirstRecordsPage: true,
      preparationConcurrency: 3,
    },
  )
})

test("T14 cancelled waiters receive no partial files while admitted service work completes without granting a new acquisition", async () => {
  const revisions = await sourceRevisions()
  await setup(
    async ({ source, root, input, options, snapshotId }) => {
      const hold = source.holdNext({
        method: "POST",
        path: recordsPath,
        afterHeaders: true,
      })
      const controllers = [new AbortController(), new AbortController()]
      const first = readResources(input, {
        ...options,
        signal: controllers[0]!.signal,
      })
      await hold.reached
      const second = readResources(input, {
        ...options,
        signal: controllers[1]!.signal,
      })
      await joinedEligibility(source, input.budget.timeBudgetMs, 4)
      await sourceFact(source, root, "applying", revisions.applying)
      controllers.forEach((controller) => controller.abort())
      const cancelled = await Promise.all([first, second])
      expect(cancelled.map((result) => result.status)).toEqual(["cancelled", "cancelled"])
      expect(cancelled.every((result) => !("files" in result))).toBe(true)
      expect(bodyCalls(source)[0].closed_monotonic_ns).toBeNull()
      await expect(
        readFile(
          join(options.env.NTN_SKILLS_HOME, artifactFileKey(snapshotId, "scripts/read-only.sh")),
        ),
      ).rejects.toMatchObject({ code: "ENOENT" })
      const denied = await readResources(input, options)
      expect(denied).toMatchObject({
        status: "failed",
        error: { code: "CURRENT_SOURCE_NOT_READY" },
      })
      expect(bodyCalls(source)).toHaveLength(1)
      hold.release()
      const closed = await hold.closed
      expect(closed.terminal).toBe("finished")
      expect(closed.response_bytes_complete).toBe(true)
      await vi.waitFor(
        async () =>
          expect(
            await readFile(
              join(
                options.env.NTN_SKILLS_HOME,
                artifactFileKey(snapshotId, "scripts/read-only.sh"),
              ),
            ),
          ).toEqual(Buffer.from(raw)),
        { timeout: input.budget.timeBudgetMs },
      )
      await sourceFact(source, root, "ready-B", revisions.second)
      const next = await selectAfterSourceRevision(input, options, snapshotId)
      ready(await readResources(next, options))
      await idle(source)
      // A fresh current admission may reuse the exact acquired bytes. It does
      // not inherit A's eligibility or manufacture another retained body tree.
      expect(bodyCalls(source)).toHaveLength(1)
      const calls = source.requests.length
      ready(await readResources(next, options))
      expect(source.requests).toHaveLength(calls)
      noConsumerWrites(source)
    },
    { currentSource: revisions.first, preparationConcurrency: 3 },
  )
})

test("T14 shared 429 retry spends each caller's original budget and publishes no partial ready tree", async () => {
  const revisions = await sourceRevisions()
  await setup(
    async ({ source, root, input, options, snapshotId }) => {
      // Two complete eligibility passes share a 100 ms request scheduler. Leave
      // room for both to join before testing the deliberately longer 429 wait.
      // Each caller still has one deadline measured from its own public call.
      // The outer test also waits out the shared Retry-After before fresh reads.
      const bounded = {
        ...input,
        budget: { ...input.budget, timeBudgetMs: 10000 },
      }
      const elapsed: number[] = []
      const read = async (index: number) => {
        const started = process.hrtime.bigint()
        const result = await readResources(bounded, options)
        elapsed[index] = Number(process.hrtime.bigint() - started) / 1e6
        return result
      }
      const hold = source.holdNext({ method: "POST", path: recordsPath })
      const first = read(0)
      await hold.reached
      const second = read(1)
      await joinedEligibility(source, bounded.budget.timeBudgetMs, 4)
      expect(bodyCalls(source)).toHaveLength(1)
      expect(bodyCalls(source)[0].closed_monotonic_ns).toBeNull()
      await sourceFact(source, root, "applying", revisions.applying)
      source.rejectNext({
        method: "POST",
        path: recordsPath,
        retryAfterSeconds: 20,
      })
      hold.release()
      expect(await hold.closed).toMatchObject({
        status: 200,
        terminal: "finished",
      })
      const failed = await Promise.all([first, second])
      expect(failed).toEqual(
        failed.map(() =>
          expect.objectContaining({
            status: "failed",
            error: expect.objectContaining({ code: "RESOURCE_TIME_BUDGET" }),
          }),
        ),
      )
      expect(failed.every((result) => !("files" in result))).toBe(true)
      expect(elapsed).toHaveLength(2)
      for (const elapsedMs of elapsed) {
        expect(elapsedMs).toBeGreaterThanOrEqual(bounded.budget.timeBudgetMs - 100)
        expect(elapsedMs).toBeLessThan(bounded.budget.timeBudgetMs + 2000)
      }
      await idle(source)
      expect(bodyCalls(source).map((row: { status: number }) => row.status)).toEqual([200, 429])
      await expect(
        readFile(
          join(options.env.NTN_SKILLS_HOME, artifactFileKey(snapshotId, "scripts/read-only.sh")),
        ),
      ).rejects.toMatchObject({ code: "ENOENT" })
      const denied = await readResources(input, options)
      expect(denied).toMatchObject({
        status: "failed",
        error: { code: "CURRENT_SOURCE_NOT_READY" },
      })
      expect(bodyCalls(source)).toHaveLength(2)
      await sourceFact(source, root, "ready-B", revisions.second)
      const next = await selectAfterSourceRevision(input, options, snapshotId)
      ready(await readResources(next, options))
      await idle(source)
      expect(bodyCalls(source).map((row: { status: number }) => row.status)).toEqual([
        200, 429, 200, 200,
      ])
      noConsumerWrites(source)
    },
    { currentSource: revisions.first, emptyFirstRecordsPage: true },
  )
}, 45_000)
