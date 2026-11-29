import { currentLibrary } from "../../core/test/shared-current-fixture.ts"
import { afterAll, beforeAll, expect, test } from "bun:test"
import { createHttpProbe } from "./http-probe.ts"
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const main = new URL("../dist/ntn-skills.js", import.meta.url).pathname
const http = createHttpProbe()
afterAll(() => http.close())
beforeAll(async () => {
  const build = Bun.spawn(["bun", "run", "build"], {
    cwd: new URL("../../../", import.meta.url).pathname,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exit] = await Promise.all([
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
    build.exited,
  ])
  if (exit !== 0) throw new Error(`Fresh production CLI build failed: ${stdout}\n${stderr}`)
}, 120_000)
const node = (() => {
  const executable = Bun.which("node")
  if (!executable) throw new Error("Node.js is required for the production CLI consumer tests.")
  // Resolve version-manager shims before invoke() isolates HOME.
  const resolved = Bun.spawnSync([executable, "--print", "process.execPath"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  if (resolved.exitCode !== 0)
    throw new Error(`Could not resolve the Node.js executable: ${resolved.stderr.toString()}`)
  return resolved.stdout.toString().trim()
})()
const snapshot = `s_${"0".repeat(64)}`
const pinned = `skill://sample/SKILL.md?library=cc029b5c-680e-576d-a381-a069d3f9f26e&snapshot=${snapshot}`
interface InvocationResult {
  stdout: string
  stderr: string
  exit: number
  onlineCalled: boolean
}
async function invoke(
  args: string[],
  options: {
    inaccessible?: boolean
    traceOnline?: boolean
    root?: string
    runtime?: string
    entrypoint?: string
  } = {},
) {
  const root = options.root ?? (await mkdtemp(join(tmpdir(), "ntn-skills-cli-test-")))
  const requestsBefore = http.calls()
  const selectedRoot = options.inaccessible ? "/nonexistent/ntn-skills-cli-help" : root
  const environment = { ...process.env }
  // These tests exercise this freshly built package, not a caller's development checkout.
  delete environment.NTN_SKILLS_DEV_ROOT
  const child = Bun.spawn([options.runtime ?? node, options.entrypoint ?? main, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
    env: {
      ...environment,
      NOTION_API_TOKEN: options.traceOnline ? "controlled-offline-probe-token" : "",
      NOTION_WORKSPACE_ID: "",
      NOTION_API_BASE_URL: http.origin,
      HOME: join(root, "home"),
      XDG_DATA_HOME: join(root, "xdg-data"),
      NTN_SKILLS_HOME: join(selectedRoot, "state"),
      NTN_SKILLS_CONFIG_HOME: join(selectedRoot, "config"),
      NTN_SKILLS_CACHE_HOME: join(selectedRoot, "cache"),
      NTN_SKILLS_SCHEDULER_ROOT: join(
        options.inaccessible ? selectedRoot : await realpath(root),
        "scheduler",
      ),
      XDG_STATE_HOME: join(root, "xdg-state"),
      XDG_CONFIG_HOME: join(root, "xdg-config"),
      XDG_CACHE_HOME: join(root, "xdg-cache"),
    },
  })
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  const onlineCalled = http.calls() !== requestsBefore
  return { stdout, stderr, exit, onlineCalled }
}
function jsonFailure(result: InvocationResult, code: string, exit = 2) {
  expect(result.exit, JSON.stringify(result)).toBe(exit)
  // Runtime diagnostics may use stderr; command errors remain one JSON value on stdout.
  expect(result.stdout.trim().split("\n")).toHaveLength(1)
  const output = JSON.parse(result.stdout)
  expect(output.ok).toBe(false)
  expect(output.error.code).toBe(code)
  expect(typeof output.error.message).toBe("string")
  expect(output.error.message.length).toBeGreaterThan(0)
}
async function invalid(args: string[]) {
  const result = await invoke(args, { traceOnline: true })
  jsonFailure(result, "INVALID_ARGUMENT")
  expect(result.onlineCalled).toBe(false)
}

test("retired root commands and name-based replacement are rejected offline", async () => {
  for (const args of [
    ["open", "sample"],
    ["import", "missing.md"],
    ["builtin", "list"],
    ["config", "show"],
    ["cache", "status"],
    ["database", "list"],
    ["source", "list"],
    ["doctor"],
    ["resume", "operation-id"],
    ["ctl", "sync", "status"],
    ["ctl", "sync", "reconcile", "binding"],
    ["replace", "missing.md"],
    ["replace", "missing.md", "--target", "Sample Skill"],
    ["create", "missing.md"],
    ["apply", "sample", "--input", "missing"],
    ["adopt", "sample"],
    ["ctl", "builtin", "publish", "notion/ntn-skills-maintain"],
    ["ctl", "config", "set", "builtin_database", "retired"],
    ["ctl", "config", "unset", "builtin_database"],
    ["ctl", "library", "source", "list"],
    ["ctl", "library", "file", "takeover", "sample"],
    ["ctl", "repair", "plan"],
    ["ctl", "operation", "reconcile", "old-operation"],
    ["read", "sample", "--read-only"],
    ["read", "sample", "--authoring"],
  ])
    await invalid(args)
}, 60000)

test("library initialization exposes explicit continuation and rejects incomplete selectors offline", async () => {
  const schema = await invoke(["schema", "ctl", "library", "init"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(schema.exit).toBe(0)
  expect(schema.onlineCalled).toBe(false)
  expect(JSON.parse(schema.stdout).schema.parameters).toContainEqual(
    expect.objectContaining({ name: "resume", type: "boolean", default: false }),
  )
  const help = await invoke(["ctl", "library", "init", "--help"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(help.exit).toBe(0)
  expect(help.onlineCalled).toBe(false)
  expect(help.stdout).toContain("structure is ready")
  expect(help.stdout).toContain("library.library_id")
  expect(help.stdout.replace(/\s+/g, " ")).toContain("next.argv is a read-only list")
  expect(help.stdout.replace(/\s+/g, " ")).toContain(
    "does not create Skill content or copy builtins",
  )
  expect(help.stdout).toContain("read-only reconciliation")
  expect(help.stdout).toContain("--resume")
  const parent = "11111111-1111-4111-8111-111111111111"
  for (const flags of [
    ["--parent", parent, "--resume"],
    ["--operation", "library-test", "--resume"],
    ["--library", parent, "--resume"],
    ["--library", parent, "--operation", "library-test"],
  ])
    await invalid(["ctl", "library", "init", ...flags])
}, 30_000)

test("read schema exposes official parameter types and requiredness offline", async () => {
  const result = await invoke(["schema", "read"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(result.exit).toBe(0)
  expect(result.stderr).toBe("")
  expect(result.onlineCalled).toBe(false)
  const output = JSON.parse(result.stdout)
  expect(output).toMatchObject({
    ok: true,
    format: "effect-cli-schema",
    version: 1,
    command: ["read"],
  })
  expect(output.schema.parameters).toContainEqual(
    expect.objectContaining({
      name: "target",
      kind: "argument",
      type: "string",
      required: true,
      min_occurrences: 1,
      max_occurrences: 1,
    }),
  )
  expect(output.schema.parameters).toContainEqual(
    expect.objectContaining({
      name: "offline",
      kind: "flag",
      type: "boolean",
      required: false,
      min_occurrences: 0,
      max_occurrences: 1,
      default: false,
    }),
  )
  expect(output.schema.args).toBeUndefined()
  for (const retired of ["authoring", "read-only"])
    expect(
      output.schema.parameters.some((parameter: { name: string }) => parameter.name === retired),
    ).toBe(false)
  expect(output.schema.flags).toBeUndefined()
  expect(Array.isArray(output.schema.commands)).toBe(true)
}, 15000)

test("current management and export schemas contain no historical compatibility routes", async () => {
  for (const [path, names] of [
    [["ctl"], ["api", "cache", "config", "doctor", "library", "prepare", "resolve", "views"]],
    [
      ["ctl", "library"],
      [
        "files",
        "import",
        "import-batch",
        "init",
        "inspect",
        "members-plan",
        "operation",
        "profile",
        "projection",
        "skill",
        "source",
      ],
    ],
    [
      ["ctl", "library", "skill"],
      ["create", "register", "remove", "update"],
    ],
    [
      ["ctl", "library", "source"],
      [
        "apply",
        "check",
        "disable",
        "enable",
        "manager",
        "materialize",
        "members",
        "refresh",
        "remove",
        "restore-follow",
        "sync",
        "takeover",
      ],
    ],
    [["skills"], ["get", "list", "path"]],
  ] satisfies Array<[string[], string[]]>) {
    const result = await invoke(["schema", ...path], {
      inaccessible: true,
      traceOnline: true,
    })
    expect(result.exit).toBe(0)
    expect(result.onlineCalled).toBe(false)
    expect(
      JSON.parse(result.stdout)
        .schema.commands.map((command: { name: string }) => command.name)
        .sort(),
    ).toEqual(names)
  }
  const exported = await invoke(["schema", "export"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(exported.exit).toBe(0)
  expect(exported.onlineCalled).toBe(false)
  expect(
    JSON.parse(exported.stdout).schema.parameters.some(
      (parameter: { name: string }) => parameter.name === "projection",
    ),
  ).toBe(false)
  await invalid(["export", "sample", "--output", "out", "--projection", "source"])
  const imported = await invoke(["schema", "ctl", "library", "import"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(imported.exit).toBe(0)
  expect(imported.onlineCalled).toBe(false)
  const parameters = JSON.parse(imported.stdout).schema.parameters
  for (const name of ["input", "library", "skill-id"])
    expect(
      parameters.find((parameter: { name: string }) => parameter.name === name)?.required,
    ).toBe(true)
  for (const flags of [
    ["--resume"],
    ["--resume", "--operation", "pending", "--dry-run"],
    ["--supersede", "pending"],
    ["--supersede", "pending", "--operation", "pending"],
    ["--supersede", "pending", "--operation", "replacement", "--resume"],
    ["--storage", "markdown_files"],
  ])
    await invalid([
      "ctl",
      "library",
      "import",
      "missing.md",
      "--library",
      "11111111-1111-4111-8111-111111111111",
      "--skill-id",
      "sample",
      ...flags,
    ])
  for (const path of [
    ["create"],
    ["ctl", "library", "source", "list"],
    ["ctl", "operation"],
    ["ctl", "repair"],
  ])
    await invalid(["schema", ...path])
}, 30000)

test("members-plan schema and help describe read-only discovery offline", async () => {
  const command = ["ctl", "library", "members-plan"]
  const schema = await invoke(["schema", ...command], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(schema.exit).toBe(0)
  expect(schema.onlineCalled).toBe(false)
  const result = JSON.parse(schema.stdout)
  expect(result.command).toEqual(command)
  const parameters = result.schema.parameters
  for (const [name, kind] of [
    ["input", "argument"],
    ["library", "flag"],
    ["skill-id", "flag"],
  ])
    expect(parameters).toContainEqual(
      expect.objectContaining({
        name,
        kind,
        type: "string",
        required: true,
        min_occurrences: 1,
        max_occurrences: 1,
      }),
    )
  for (const name of ["bindings", "output"])
    expect(parameters).toContainEqual(
      expect.objectContaining({
        name,
        kind: "flag",
        type: "string",
        required: false,
        min_occurrences: 0,
        max_occurrences: 1,
      }),
    )
  for (const name of ["operation", "resume", "supersede"])
    expect(parameters.some((parameter: { name: string }) => parameter.name === name)).toBe(false)
  const help = await invoke([...command, "--help"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(help.exit).toBe(0)
  expect(help.onlineCalled).toBe(false)
  const prose = help.stdout.replace(/\s+/gu, " ")
  expect(prose).toContain("without changing Notion")
  expect(prose).toContain("Requires is retained and never inferred")
  expect(prose).toContain("--bindings")
  expect(prose).toContain("--output")
}, 15000)

test("unknown flags, obsolete selectors and conflicting paths fail before online handlers", async () => {
  for (const args of [
    ["read", "--unexpected"],
    ["nonexistent"],
    ["--wizard"],
    ["ls", "sample"],
    ["databases"],
    ["read", "sample", "SKILL.md"],
    ["read", "--snapshot", snapshot],
    ["read", "skill://sample/SKILL.md", "--path", "guide.md"],
    ["read", "guide.md", "--from", "skill://sample/SKILL.md", "--path", "guide.md"],
    ["write", "sample", "--input", "missing.md", "--offline"],
    ["replace", "missing.md", "--target", "11111111-1111-4111-8111-111111111111", "--refresh"],
    ["ctl", "doctor", "--max-age", "0"],
    [
      "replace",
      "missing.md",
      "--target",
      `skill://sample/references/guide.md?snapshot=${snapshot}`,
    ],
  ])
    await invalid(args)
}, 60000)

test("explicit identity reads and valid freshness policies require the independent service", async () => {
  for (const command of [
    ["list", "--library", "cc029b5c-680e-576d-a381-a069d3f9f26e"],
    ["read", "skill://sample?library=cc029b5c-680e-576d-a381-a069d3f9f26e"],
    ["files", "skill://sample?library=cc029b5c-680e-576d-a381-a069d3f9f26e"],
    [
      "export",
      "skill://sample?library=cc029b5c-680e-576d-a381-a069d3f9f26e",
      "--output",
      "output.zip",
    ],
  ]) {
    for (const flags of [
      [],
      ["--refresh"],
      ...["0", "0s", "1s", "2m", "3h", "4d"].map((duration) => ["--max-age", duration]),
    ]) {
      jsonFailure(await invoke([...command, ...flags]), "SERVICE_UNAVAILABLE", 1)
    }
  }
  jsonFailure(await invoke(["read", "skill://sample/%2e%2e/secret"]), "INVALID_PATH", 1)
}, 120000)

test("offline policy fails explicitly without a safe cached identity", async () => {
  for (const command of [
    ["list", "--library", "cc029b5c-680e-576d-a381-a069d3f9f26e"],
    ["read", "skill://sample?library=cc029b5c-680e-576d-a381-a069d3f9f26e"],
    ["files", "skill://sample?library=cc029b5c-680e-576d-a381-a069d3f9f26e"],
    [
      "export",
      "skill://sample?library=cc029b5c-680e-576d-a381-a069d3f9f26e",
      "--output",
      "output.zip",
    ],
  ]) {
    const result = await invoke([...command, "--offline"], {
      traceOnline: true,
    })
    jsonFailure(result, "CACHE_SCOPE_UNAVAILABLE", 1)
    expect(result.onlineCalled).toBe(false)
  }
}, 30000)

test("read policies reject combinations and invalid durations before online work", async () => {
  for (const command of [
    ["list", "--library", "cc029b5c-680e-576d-a381-a069d3f9f26e"],
    ["read", "sample"],
    ["files", "sample"],
    ["export", "sample", "--output", "output.zip"],
  ]) {
    for (const flags of [
      ["--refresh", "--offline"],
      ["--refresh", "--max-age", "1s"],
      ["--offline", "--max-age", "0"],
      ...["1", "-1s", "1.5s", "NaN", "Infinity", "1ms", "9007199254740992d"].map((duration) => [
        "--max-age",
        duration,
      ]),
    ])
      await invalid([...command, ...flags])
  }
}, 120000)

test("pinned and relative pinned reads allow offline but reject refresh and age overrides", async () => {
  for (const command of [
    ["read", snapshot],
    ["read", pinned],
    ["read", "guide.md", "--from", pinned],
    ["files", snapshot],
    ["files", pinned],
    ["export", pinned, "--output", "output.zip"],
  ]) {
    for (const policy of [["--refresh"], ["--max-age", "0"], ["--max-age", "1m"]])
      await invalid([...command, ...policy])
    const result = await invoke([...command, "--offline"], {
      traceOnline: true,
    })
    jsonFailure(result, "SNAPSHOT_MISSING", 1)
    expect(result.onlineCalled).toBe(false)
  }
}, 60000)

test("parser errors return the relevant offline help command", async () => {
  for (const [args, next] of [
    [["read"], ["ntn-skills", "read", "--help"]],
    [
      ["ctl", "library", "inspect", "--unknown-option"],
      ["ntn-skills", "ctl", "library", "inspect", "--help"],
    ],
    [["unknown-command"], ["ntn-skills", "--help"]],
  ] satisfies Array<[string[], string[]]>) {
    const failed = await invoke(args, {
      inaccessible: true,
      traceOnline: true,
    })
    jsonFailure(failed, "INVALID_ARGUMENT")
    expect(failed.onlineCalled).toBe(false)
    expect(JSON.parse(failed.stdout).next.argv).toEqual(next)
    const help = await invoke(next.slice(1), {
      inaccessible: true,
      traceOnline: true,
    })
    expect(help.exit).toBe(0)
    expect(help.onlineCalled).toBe(false)
  }
}, 30000)

test("implicit root help works offline", async () => {
  const result = await invoke([], { inaccessible: true, traceOnline: true })
  expect(result.exit).toBe(0)
  expect(result.stderr).toBe("")
  expect(result.onlineCalled).toBe(false)
})

test("current help and schema expose the same small command tree", async () => {
  const root = await invoke(["schema"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(root.exit).toBe(0)
  expect(root.onlineCalled).toBe(false)
  const tree = JSON.parse(root.stdout).schema
  expect(tree.commands.map((command: { name: string }) => command.name).sort()).toEqual([
    "auth",
    "ctl",
    "export",
    "files",
    "list",
    "read",
    "schema",
    "service",
    "skills",
    "use",
  ])
  const ctl = tree.commands.find((command: { name: string }) => command.name === "ctl")
  expect(ctl.commands).toEqual([])
  expect(ctl.has_subcommands).toBe(true)
  const help = await invoke(["--help"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(help.exit).toBe(0)
  expect(help.onlineCalled).toBe(false)
  expect(help.stdout).not.toContain("--session-bindings")
}, 30000)

test("new and existing singleton strings and Booleans reject repetition", async () => {
  for (const args of [
    ["read", "sample", "--refresh", "--refresh"],
    ["files", "sample", "--offline", "--offline"],
    ["list", "--max-age", "0", "--max-age=1s"],
    ["list", "--query", "a", "--query=a"],
    ["read", "sample", "--raw", "--raw"],
    ["read", "sample", "--path", "a", "--path=a"],
    ["read", "sample", "--lines", "1", "--lines=1"],
    ["read", "a", "--from", pinned, `--from=${pinned}`],
    ["export", "sample", "--output", "a.zip", "--output=a.zip"],
    ["export", "sample", "--output", "a.zip", "--format", "zip", "--format=zip"],
    [
      "replace",
      "missing.md",
      "--target",
      "11111111-1111-4111-8111-111111111111",
      "--target=sample",
    ],
    [
      "replace",
      "missing.md",
      "--target",
      "11111111-1111-4111-8111-111111111111",
      "--name",
      "Sample",
      "--name=Sample",
    ],
    ["create", "missing.md", "--description", "a", "--description=a"],
    [
      "replace",
      "missing.md",
      "--target",
      "11111111-1111-4111-8111-111111111111",
      "--dry-run",
      "--dry-run",
    ],
    ["ctl", "sync", "local", "bind", "sample", "--path", "a", "--path=a"],
    ["ctl", "sync", "local", "bind", "sample", "--path", "a", "--as", "b", "--as=b"],
    ["ctl", "sync", "local", "plan", "--all", "--all"],
    ["ctl", "sync", "local", "plan", "b", "--from", "local", "--from=local"],
    ["ctl", "sync", "local", "plan", "b", "--output", "a.json", "--output=a.json"],
    ["ctl", "sync", "local", "apply", "--plan", "p_a", "--plan=p_a"],
    ["ctl", "sync", "local", "status", "--refresh", "--refresh"],
    ["ctl", "sync", "local", "unbind", "b", "--dry-run", "--dry-run"],
    ["ctl", "cache", "clear", "--all", "--all"],
    ["ctl", "cache", "clear", "--all", "--dry-run", "--dry-run"],
    ["ctl", "config", "set-token", "--stdin", "--stdin"],
    ["ctl", "operation", "resume", "p_fixture", "--progress", "--progress"],
    ["create", "missing.md", "--progress", "--progress"],
    [
      "replace",
      "missing.md",
      "--target",
      "11111111-1111-4111-8111-111111111111",
      "--progress",
      "--progress",
    ],
    ["write", "sample", "--input", "missing.md", "--progress", "--progress"],
    ["ctl", "builtin", "publish", "notion/ntn-skills-maintain", "--progress", "--progress"],
  ])
    await invalid(args)
}, 90000)

test("cache duration configuration persists across processes and preserves other configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "ntn-skills-cli-policy-"))
  await mkdir(join(root, "config"))
  const original = {
    token: "offline-fixture-token",
    default_library: "11111111-1111-4111-8111-111111111111",
    sources: [],
  }
  await writeFile(join(root, "config", "config.json"), JSON.stringify(original))
  for (const milliseconds of [0, 1000, 120000, 10800000, 345600000]) {
    const result = await invoke(
      ["ctl", "config", "set", "cache_policy.read_max_age_ms", String(milliseconds)],
      {
        root,
      },
    )
    expect(result.exit).toBe(0)
    expect(JSON.parse(result.stdout).config.effective_cache_policy.read_max_age_ms).toBe(
      milliseconds,
    )
    const show = JSON.parse((await invoke(["ctl", "config", "show"], { root })).stdout)
    expect(show.config.effective_cache_policy.read_max_age_ms).toBe(milliseconds)
    expect(show.config.default_library).toBe(original.default_library)
    expect(show.config.token_configured).toBe(true)
    expect(show.config.token).toBeUndefined()
  }
  for (const duration of ["-1", "1s", "1.5", "9007199254740992"]) {
    for (const key of ["cache_policy.read_max_age_ms", "cache_policy.catalog_max_age_ms"])
      await invalid(["ctl", "config", "set", key, duration])
  }
  const clear = await invoke(["ctl", "config", "unset", "cache_policy.read_max_age_ms"], { root })
  expect(clear.exit).toBe(0)
  const show = JSON.parse((await invoke(["ctl", "config", "show"], { root })).stdout)
  expect(show.config.effective_cache_policy).toEqual({
    read_max_age_ms: 3600000,
    catalog_max_age_ms: 60000,
  })
  expect(show.config.default_library).toBe(original.default_library)
  expect(show.config.token_configured).toBe(true)
}, 60000)

test("consumer catalog identity follows remote scope without local configuration partitions", async () => {
  const root = await mkdtemp(join(tmpdir(), "ntn-skills-catalog-identity-"))
  await mkdir(join(root, "config"))
  const database = "11111111-1111-4111-8111-111111111111"
  const otherDatabase = "22222222-2222-4222-8222-222222222222"
  const source = {
    alias: "shared",
    database_id: currentLibrary.skills.database_id,
    title: "Shared",
    data_source_ids: [currentLibrary.skills.data_source_id],
    shared_library: { ...currentLibrary, library_id: database },
  }
  const original = { token: "offline-fixture-token", sources: [source] }
  const save = (value: unknown) =>
    writeFile(join(root, "config", "config.json"), JSON.stringify(value))
  const identity = async (selector?: string) => {
    const result = await invoke(
      ["ctl", "cache", "identity", ...(selector ? ["--library", selector] : [])],
      { root, traceOnline: true },
    )
    expect(result.exit).toBe(0)
    expect(result.onlineCalled).toBe(false)
    expect(result.stdout).not.toContain(original.token)
    return JSON.parse(result.stdout)
  }
  await save(original)
  const first = await identity(database)
  expect((await identity("shared")).identity).toBe(first.identity)
  expect((await identity(database.replaceAll("-", "").toUpperCase())).identity).toBe(first.identity)
  jsonFailure(
    await invoke(["ctl", "cache", "identity"], { root, traceOnline: true }),
    "LIBRARY_CONTEXT_REQUIRED",
    1,
  )
  const localPreferences = {
    ...original,
    default_library: otherDatabase,
    cache_policy: { read_max_age_ms: 1000, catalog_max_age_ms: 120000 },
  }
  await save(localPreferences)
  const changedPolicy = await identity(database)
  expect(changedPolicy.identity).toBe(first.identity)
  expect(changedPolicy.catalog_max_age_ms).toBe(120000)
  expect((await identity(otherDatabase)).identity).not.toBe(first.identity)
  expect((await identity()).identity).toBe((await identity(otherDatabase)).identity)
  await save({ ...original, upstream_database: otherDatabase })
  const retired = await invoke(["ctl", "cache", "identity", "--library", database], {
    root,
    traceOnline: true,
  })
  jsonFailure(retired, "STATE_CUTOVER_REQUIRED", 1)
  expect(retired.onlineCalled).toBe(false)
  expect(retired.stdout).not.toContain(original.token)
  await save({ ...original, token: "another-offline-credential" })
  expect((await identity(database)).identity).not.toBe(first.identity)
}, 30000)

test("current relative resolution preserves owner without consulting Notion", async () => {
  const result = await invoke(
    [
      "ctl",
      "resolve",
      "../assets/guide.md",
      "--from",
      "skill://sample/references/page.md?library=cc029b5c-680e-576d-a381-a069d3f9f26e",
    ],
    { traceOnline: true },
  )
  expect(result.exit).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    ok: true,
    ref: "skill://sample/assets/guide.md?library=cc029b5c-680e-576d-a381-a069d3f9f26e",
  })
  expect(result.onlineCalled).toBe(false)
  const fixed = await invoke(
    [
      "ctl",
      "resolve",
      "../assets/guide.md",
      "--from",
      `skill://sample/references/page.md?library=cc029b5c-680e-576d-a381-a069d3f9f26e&snapshot=${snapshot}`,
    ],
    { traceOnline: true },
  )
  jsonFailure(fixed, "SNAPSHOT_MISSING", 1)
  expect(fixed.onlineCalled).toBe(false)
})
test("explicit help takes precedence over repeated singleton values", async () => {
  const result = await invoke(["list", "--library", "frontend", "--library", "ops", "--help"], {
    inaccessible: true,
    traceOnline: true,
  })
  expect(result.exit).toBe(0)
  expect(result.onlineCalled).toBe(false)
})

test("bundled skills are discoverable offline without installing or creating application state", async () => {
  const root = await mkdtemp(join(tmpdir(), "ntn-skills-bundled-"))
  const options = { root, inaccessible: true, traceOnline: true }
  const listed = await invoke(["skills", "list", "--json"], options)
  expect(listed.exit).toBe(0)
  expect(listed.stderr).toBe("")
  expect(listed.onlineCalled).toBe(false)
  const skills = JSON.parse(listed.stdout).skills
  expect(skills.map((skill: { name: string }) => skill.name)).toEqual([
    "ntn-skills",
    "ntn-skills-maintain",
    "ntn-skills-sync",
  ])
  for (const skill of skills) {
    expect(skill).toMatchObject({ origin: "builtin", publisher: "ntn-skills" })
    expect(skill.installation).toBeUndefined()
  }
  for (const args of [["skills"], ["skills", "list"], ["skills", "--json"]]) {
    const result = await invoke(args, options)
    expect(result.exit).toBe(0)
    expect(result.stderr).toBe("")
    expect(result.onlineCalled).toBe(false)
    for (const skill of skills) expect(result.stdout).toContain(skill.name)
  }
  expect(await readdir(root)).toEqual([])
}, 30000)

test("bundled get returns exact Markdown, complete supporting files and real package paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "ntn-skills-bundled-read-"))
  const options = { root, inaccessible: true, traceOnline: true }
  for (const name of ["ntn-skills", "ntn-skills-maintain", "ntn-skills-sync"]) {
    const pathResult = await invoke(["skills", "path", name], options)
    expect(pathResult.exit).toBe(0)
    expect(pathResult.stderr).toBe("")
    expect(pathResult.onlineCalled).toBe(false)
    const directory = pathResult.stdout.trim()
    const expected = await readFile(join(directory, "SKILL.md"), "utf8")
    const read = await invoke(["skills", "get", name], options)
    expect(read.exit).toBe(0)
    expect(read.stderr).toBe("")
    expect(read.onlineCalled).toBe(false)
    expect(read.stdout).toBe(expected)
    const json = await invoke(["skills", "get", name, "--json"], options)
    expect(json.stderr).toBe("")
    expect(JSON.parse(json.stdout)).toMatchObject({
      source: "builtin",
      path: "SKILL.md",
      content: expected,
    })
    const full = await invoke(["skills", "get", name, "--full", "--json"], options)
    expect(full.exit).toBe(0)
    expect(full.stderr).toBe("")
    expect(full.onlineCalled).toBe(false)
    const files = JSON.parse(full.stdout).files
    expect(files.length).toBeGreaterThan(1)
    for (const file of files) {
      expect(file.content).toBe(await readFile(join(directory, file.path), "utf8"))
      expect(file.bytes).toBe(Buffer.byteLength(file.content))
    }
    const reference = files.find((file: { path: string }) => file.path !== "SKILL.md")
    const selected = await invoke(["skills", "get", name, "--path", reference.path], options)
    expect(selected.exit).toBe(0)
    expect(selected.stdout).toBe(reference.content)
    const rendered = await invoke(["skills", "get", name, "--full"], options)
    expect(rendered.exit).toBe(0)
    for (const file of files) {
      expect(rendered.stdout).toContain(`## ${file.path}`)
      expect(rendered.stdout).toContain(file.content)
    }
  }
  const all = await invoke(["skills", "get", "--all", "--json"], options)
  expect(all.exit).toBe(0)
  expect(JSON.parse(all.stdout).count).toBe(3)
  const multiple = await invoke(
    ["skills", "get", "ntn-skills", "ntn-skills-sync", "--json"],
    options,
  )
  expect(multiple.exit).toBe(0)
  expect(
    JSON.parse(multiple.stdout).skills.map(
      (result: { builtin: { name: string } }) => result.builtin.name,
    ),
  ).toEqual(["ntn-skills", "ntn-skills-sync"])
  const packageDirectory = await invoke(["skills", "path", "--json"], options)
  expect(packageDirectory.exit).toBe(0)
  expect(JSON.parse(packageDirectory.stdout).path).toContain("skills")
  expect(await readdir(root)).toEqual([])
}, 60000)

test("bundled selection rejects invalid requests before output and keeps Notion discovery separate", async () => {
  for (const args of [
    ["get"],
    ["get", "ntn-skills", "--all"],
    ["get", "ntn-skills", "--full", "--path", "SKILL.md"],
    ["get", "ntn-skills", "--json", "--json"],
    ["get", "ntn-skills", "--full", "--full"],
    ["get", "ntn-skills", "--path", "SKILL.md", "--path", "SKILL.md"],
    ["list", "--agent-dir", "somewhere"],
    ["install", "ntn-skills"],
    ["update", "ntn-skills"],
    ["status"],
    ["export", "ntn-skills"],
  ])
    await invalid(["skills", ...args])
  for (const name of ["missing", "notion/ntn-skills", "../ntn-skills"]) {
    const result = await invoke(["skills", "get", "ntn-skills", name], { traceOnline: true })
    jsonFailure(result, "BUILTIN_NOT_FOUND", 1)
    expect(result.onlineCalled).toBe(false)
    jsonFailure(await invoke(["skills", "path", name]), "BUILTIN_NOT_FOUND", 1)
  }
  jsonFailure(
    await invoke(["skills", "get", "ntn-skills", "--path", "../private"]),
    "INVALID_PATH",
    1,
  )
  jsonFailure(
    await invoke(["skills", "get", "ntn-skills", "--path", "missing.md"]),
    "FILE_NOT_FOUND",
    1,
  )
  jsonFailure(await invoke(["read", "ntn-skills"]), "SERVICE_UNAVAILABLE", 1)
  for (const command of ["list", "read", "status", "install", "update", "export"]) {
    await invalid(["ctl", "builtin", command])
  }
}, 60000)

test("ctl configuration accepts only supported keys and preserves independent settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "ntn-skills-config-contract-"))
  const call = async (args: string[]) => {
    const result = await invoke(["ctl", "config", ...args], {
      root,
      traceOnline: true,
    })
    expect(result.exit).toBe(0)
    expect(result.onlineCalled).toBe(false)
    return JSON.parse(result.stdout).config
  }
  expect(
    (await call(["set", "cache_policy.read_max_age_ms", "1234"])).effective_cache_policy
      .read_max_age_ms,
  ).toBe(1234)
  expect(
    (await call(["set", "cache_policy.catalog_max_age_ms", "5678"])).effective_cache_policy,
  ).toEqual({ read_max_age_ms: 1234, catalog_max_age_ms: 5678 })
  expect((await call(["unset", "cache_policy.read_max_age_ms"])).effective_cache_policy).toEqual({
    read_max_age_ms: 3600000,
    catalog_max_age_ms: 5678,
  })
  expect((await call(["unset", "cache_policy.catalog_max_age_ms"])).effective_cache_policy).toEqual(
    { read_max_age_ms: 3600000, catalog_max_age_ms: 60000 },
  )
  for (const args of [
    ["set", "token", "secret"],
    ["unset", "token"],
    ["set", "unknown", "value"],
    ["set", "cache_policy.read_max_age_ms", "5m"],
    ["set", "cache_policy.read_max_age_ms", "1.5"],
    ["set", "cache_policy.read_max_age_ms", "9007199254740992"],
    ["set-default", "ops"],
    ["clear-default"],
    ["set-cache-policy", "--read-max-age", "5m"],
    ["clear-cache-policy"],
    ["set-builtin-database", "ops"],
    ["clear-builtin-database"],
  ])
    await invalid(["ctl", "config", ...args])
}, 60000)
