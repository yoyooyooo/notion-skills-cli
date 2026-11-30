import { expect, test } from "@effect/vitest"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { ConfigProvider, Effect, Layer } from "effect"
import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { once } from "node:events"
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import {
  acquisitionObjectKey,
  artifactFileKey,
  artifactManifestKey,
  writeArtifactFiles,
} from "../src/artifact-files.ts"
import { createLocalDistribution, type DistributionTarget } from "../src/local-distribution.ts"
import { trashPath } from "../src/local-locks.ts"
import { aliasFor, type Snapshot } from "../src/model.ts"
import { fileRef } from "../src/ref.ts"
import { skillIdentity } from "../src/shared-content.ts"
import { selectionSnapshotIdentityInput } from "../src/snapshot-identity.ts"
import { Store, StoreLive } from "../src/store.ts"
import { currentId, currentLibrary } from "./shared-current-fixture.ts"

const hash = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex")
const binding = { scope: "distribution-fixture", library_id: currentLibrary.library_id }
const modulePath = new URL("../src/local-distribution.ts", import.meta.url).pathname
const bytes = (value: string) => new TextEncoder().encode(value)

function fixture(
  name: string,
  content = "Complete instructions\n",
  required: readonly Snapshot[] = [],
  resource?: Uint8Array,
) {
  const id = skillIdentity(binding.library_id, name)
  const files = new Map<string, Uint8Array>([["SKILL.md", bytes(content)]])
  if (resource) files.set("references/data.bin", resource)
  const record: Snapshot["record"] = {
    id,
    kind: "skill",
    name,
    alias: aliasFor(name),
    description: name + " description",
    enabled: true,
    default_context: true,
    entrypoint: "SKILL.md",
    ref: fileRef(id, "SKILL.md"),
    locator: {
      type: "shared_skill",
      library_id: binding.library_id,
      skill_id: name,
      page_id: currentId(100 + name.length),
      database_id: currentLibrary.skills.database_id,
      data_source_id: currentLibrary.skills.data_source_id,
    },
  }
  const manifest: Snapshot = {
    snapshot_id: "",
    ...binding,
    record,
    entrypoint: "SKILL.md",
    version_id: hash(JSON.stringify([...files].map(([path, value]) => [path, hash(value)]))),
    created_at: Date.now(),
    files: [...files].map(([path, value]) => ({
      path,
      bytes: value.length,
      sha256: hash(value),
      mode: "100644" as const,
    })),
    required: required.map((child) => ({
      id: child.record.id,
      ref: fileRef(child.record.id, child.entrypoint),
      metadata: child.record,
    })),
  }
  // Snapshot has no Library field; the binding is carried by its locator.
  const { library_id: _library, ...selected } = manifest as Snapshot & { library_id?: string }
  return {
    manifest: { ...selected, snapshot_id: "s_" + hash(selectionSnapshotIdentityInput(selected)) },
    files,
  }
}
function storeRun<A, E>(root: string, effect: Effect.Effect<A, E, Store>) {
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(StoreLive.pipe(Layer.provideMerge(NodeServices.layer))),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            NTN_SKILLS_HOME: root,
            NTN_SKILLS_CONFIG_HOME: join(root, "config"),
            NTN_SKILLS_CACHE_HOME: join(root, "cache"),
          }),
        ),
      ),
    ),
  )
}
async function install(root: string, selected: ReturnType<typeof fixture>) {
  const distribution = createLocalDistribution({ root })
  await distribution.withProduction({ instance_id: "fixture_producer", pid: process.pid }, () =>
    storeRun(root, writeArtifactFiles(selected.manifest, selected.files)),
  )
}
function target(manifest: Snapshot, spec = manifest.version_id): DistributionTarget {
  return { record: manifest.record, target: hash(JSON.stringify([manifest.record, spec])) }
}
async function accept(
  root: string,
  generation: number,
  manifests: readonly Snapshot[],
  specs?: readonly string[],
) {
  return createLocalDistribution({ root }).acceptTargets({
    ...binding,
    generation,
    complete: true,
    targets: manifests.map((item, index) => target(item, specs?.[index])),
  })
}
async function publish(root: string, manifest: Snapshot, requires: readonly Snapshot[] = []) {
  const distribution = createLocalDistribution({ root }),
    observed = await distribution.readTargets(binding)
  const chosen = observed.targets.find((item) => item.record.id === manifest.record.id)!
  return distribution.publishServing({
    ...binding,
    id: manifest.record.id,
    target: chosen.target,
    generation: chosen.generation,
    artifact_id: manifest.snapshot_id,
    requires: requires.map((item) => ({ id: item.record.id, artifact_id: item.snapshot_id })),
    expected_targets: [manifest, ...requires].map((item) => {
      const current = observed.targets.find((candidate) => candidate.record.id === item.record.id)!
      return { id: item.record.id, target: current.target, generation: current.generation }
    }),
  })
}
async function temporary(action: (root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "ntn-distribution-"))
  try {
    await action(root)
  } finally {
    if (process.platform === "darwin") await Effect.runPromise(trashPath(root))
  }
}
function worker(root: string, code: string, stdin = false) {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {createLocalDistribution} from ${JSON.stringify(modulePath)};const root=${JSON.stringify(root)};const binding=${JSON.stringify(binding)};const distribution=createLocalDistribution({root});${code}`,
    ],
    { stdio: [stdin ? "pipe" : "ignore", "pipe", "pipe"] },
  )
  let output = "",
    errors = ""
  child.stdout!.setEncoding("utf8").on("data", (chunk) => {
    output += chunk
  })
  child.stderr!.setEncoding("utf8").on("data", (chunk) => {
    errors += chunk
  })
  const deadline = setTimeout(() => child.kill("SIGKILL"), 20_000)
  const done = once(child, "close").then(([exit, signal]) => {
    clearTimeout(deadline)
    return { exit, signal, output, errors }
  })
  return { child, done, output: () => output }
}
async function line(process: ReturnType<typeof worker>, text: string) {
  while (!process.output().includes(text))
    await Promise.race([
      once(process.child.stdout!, "data"),
      process.done.then((result) => {
        throw new Error("Worker exited before " + text + ": " + JSON.stringify(result))
      }),
    ])
}
function updateInstance(
  root: string,
  instance: string,
  action: (value: Record<string, unknown>) => Record<string, unknown>,
) {
  const db = new DatabaseSync(join(root, "distribution.sqlite"))
  try {
    db.exec("BEGIN IMMEDIATE")
    const row = db.prepare("SELECT payload FROM instances WHERE id=?").get(instance)!
    db.prepare("UPDATE instances SET payload=? WHERE id=?").run(
      JSON.stringify(action(JSON.parse(String(row.payload)))),
      instance,
    )
    db.exec("COMMIT")
  } finally {
    db.close()
  }
}

test("Default requires every real file; entry-ready remains usable without publishing V or S", () =>
  temporary(async (root) => {
    const selected = fixture("complete", "# Complete\n", [], new Uint8Array([0, 7, 255]))
    const main = selected.manifest.record.locator
    if (main.type !== "shared_skill") throw new Error("fixture")
    const manifest: Snapshot = {
      ...selected.manifest,
      file_bindings: [
        { file_id: "main", page_id: main.page_id, path: "SKILL.md" },
        { file_id: "data", page_id: currentId(500), path: "references/data.bin" },
      ],
      shared_acquisition: {
        version: 5,
        library: currentLibrary,
        files: [
          {
            kind: "resource",
            path: "references/data.bin",
            object_id: "resource-" + "a".repeat(64),
          },
        ],
      },
    }
    const distribution = createLocalDistribution({ root })
    await distribution.withProduction({ instance_id: "partial_producer", pid: process.pid }, () =>
      storeRun(
        root,
        writeArtifactFiles(manifest, new Map([["SKILL.md", selected.files.get("SKILL.md")!]])),
      ),
    )
    expect(
      (await distribution.readInstalled({ ...binding, artifact_id: manifest.snapshot_id }))
        .local_files_ready,
    ).toBe(false)
    await accept(root, 1, [manifest])
    await expect(publish(root, manifest)).rejects.toMatchObject({ code: "SNAPSHOT_MISSING" })
    expect((await distribution.readLocalView(binding)).entries).toEqual([])
    await distribution.withProduction({ instance_id: "partial_producer", pid: process.pid }, () =>
      storeRun(
        root,
        Effect.gen(function* () {
          yield* (yield* Store).writeBytes(
            artifactFileKey(manifest.snapshot_id, "references/data.bin"),
            selected.files.get("references/data.bin")!,
            { mode: 0o444 },
          )
        }),
      ),
    )
    expect((await publish(root, manifest)).published).toBe(true)
    const view = await distribution.readLocalView(binding)
    expect(view.entries[0]?.local.directory).toBe(
      join(root, "packages", manifest.snapshot_id, "tree"),
    )
    const projected = await distribution.projectDefaults(binding)
    expect(projected.changed).toHaveLength(1)
    expect(lstatSync(projected.changed[0]!).isSymbolicLink()).toBe(true)
    expect(readlinkSync(projected.changed[0]!)).toBe(view.entries[0]?.local.directory)
    expect((await distribution.projectDefaults(binding)).changed).toEqual([])
    expect(readdirSync(join(root, "packages"))).toEqual([manifest.snapshot_id])
    expect(existsSync(join(root, "objects"))).toBe(false)
    expect(existsSync(join(root, "snapshots"))).toBe(false)
  }))

test("local reads verify entry hash and mode even when complete installation is not requested", () =>
  temporary(async (root) => {
    const selected = fixture("integrity")
    await install(root, selected)
    const distribution = createLocalDistribution({ root }),
      path = join(root, artifactFileKey(selected.manifest.snapshot_id, "SKILL.md"))
    chmodSync(path, 0o755)
    await expect(
      distribution.readInstalled({ ...binding, artifact_id: selected.manifest.snapshot_id }),
    ).rejects.toMatchObject({ code: "STATE_CORRUPT" })
    chmodSync(path, 0o644)
    writeFileSync(path, "different")
    await expect(
      distribution.readInstalled({ ...binding, artifact_id: selected.manifest.snapshot_id }),
    ).rejects.toMatchObject({ code: "STATE_CORRUPT" })
    await expect(
      distribution.readInstalled({
        ...binding,
        scope: "another-scope",
        artifact_id: selected.manifest.snapshot_id,
      }),
    ).rejects.toMatchObject({ code: "STATE_CORRUPT" })
  }))

test("V and reservations use published installation proof without rereading supporting bodies", () =>
  temporary(async (root) => {
    const selected = fixture("hot-read", "Instructions", [], new Uint8Array(1024 * 1024).fill(31))
    await install(root, selected)
    await accept(root, 1, [selected.manifest])
    await publish(root, selected.manifest)
    const reader = worker(
      root,
      "import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';const original=fs.readFileSync;fs.readFileSync=(path,...args)=>{if(String(path).includes('/tree/'))throw new Error('hot path reread body');return original(path,...args)};syncBuiltinESMExports();const view=await distribution.readLocalView(binding);if(view.entries.length!==1)throw new Error('missing V');const reserved=await distribution.reserve({...binding,instance_id:'hot_read_client',pid:process.pid});await distribution.commit({instance_id:'hot_read_client',reservation_id:reserved.reservation_id});console.log('accepted without body reads')",
    )
    const result = await reader.done
    expect(result.exit, result.errors).toBe(0)
    expect(result.output).toContain("accepted without body reads")
  }))

test("ordinary upgrades retain old complete serving; Default off revokes immediately and late completion cannot revive it", () =>
  temporary(async (root) => {
    const before = fixture("upgrade", "old body"),
      next = fixture("upgrade", "new body")
    await install(root, before)
    await install(root, next)
    const distribution = createLocalDistribution({ root })
    await accept(root, 1, [before.manifest])
    await publish(root, before.manifest)
    await distribution.projectDefaults(binding)
    const reserved = await distribution.reserve({
      ...binding,
      instance_id: "current_client",
      pid: process.pid,
    })
    const oldTarget = (await distribution.readTargets(binding)).targets[0]!
    await accept(root, 2, [next.manifest])
    const update = (await distribution.readTargets(binding)).targets[0]!
    await distribution.markFailure({
      ...binding,
      id: update.record.id,
      target: update.target,
      generation: update.generation,
      reason: "SOURCE_UNAVAILABLE",
    })
    const retained = await distribution.readLocalView(binding)
    expect(retained.entries[0]?.local.artifact_id).toBe(before.manifest.snapshot_id)
    expect(retained.failed).toEqual([{ id: update.record.id, reason: "SOURCE_UNAVAILABLE" }])
    expect((await publish(root, next.manifest)).published).toBe(true)
    await distribution.acceptTargets({
      ...binding,
      generation: 3,
      complete: true,
      targets: [
        { ...target(next.manifest), record: { ...next.manifest.record, default_context: false } },
      ],
    })
    expect((await distribution.readLocalView(binding)).entries).toEqual([])
    expect(
      (
        await distribution.publishServing({
          ...binding,
          id: oldTarget.record.id,
          target: oldTarget.target,
          generation: oldTarget.generation,
          artifact_id: before.manifest.snapshot_id,
          requires: [],
          expected_targets: [
            { id: oldTarget.record.id, target: oldTarget.target, generation: oldTarget.generation },
          ],
        })
      ).published,
    ).toBe(false)
    await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })
    expect(existsSync(join(root, artifactManifestKey(before.manifest.snapshot_id)))).toBe(true)
    await distribution.commit({
      instance_id: "current_client",
      reservation_id: reserved.reservation_id,
    })
    await distribution.projectDefaults(binding)
    await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })
    expect(existsSync(join(root, artifactManifestKey(before.manifest.snapshot_id)))).toBe(true)
    await accept(root, 4, [next.manifest])
    expect((await distribution.readLocalView(binding)).entries).toEqual([])
  }))

test("Requires observations participate in the publication barrier and explicit denial revokes the parent", () =>
  temporary(async (root) => {
    const child = fixture("child"),
      parent = fixture("parent", "Parent body", [child.manifest])
    await install(root, child)
    await install(root, parent)
    const distribution = createLocalDistribution({ root })
    await accept(root, 1, [parent.manifest, child.manifest])
    const before = await distribution.readTargets(binding)
    const parentTarget = before.targets.find(
      (item) => item.record.id === parent.manifest.record.id,
    )!
    await publish(root, parent.manifest, [child.manifest])
    await accept(
      root,
      2,
      [parent.manifest, child.manifest],
      [parent.manifest.version_id, "new-child-spec"],
    )
    expect(
      (
        await distribution.publishServing({
          ...binding,
          id: parent.manifest.record.id,
          target: parentTarget.target,
          generation: parentTarget.generation,
          artifact_id: parent.manifest.snapshot_id,
          requires: [{ id: child.manifest.record.id, artifact_id: child.manifest.snapshot_id }],
          expected_targets: before.targets.map((item) => ({
            id: item.record.id,
            target: item.target,
            generation: item.generation,
          })),
        })
      ).published,
    ).toBe(false)
    await distribution.acceptTargets({
      ...binding,
      generation: 3,
      complete: false,
      targets: [],
      denied_ids: [child.manifest.record.id],
    })
    expect((await distribution.readLocalView(binding)).entries).toEqual([])
    expect(
      (await distribution.readTargets(binding)).targets.find(
        (item) => item.record.id === parent.manifest.record.id,
      )?.serving,
    ).toBeUndefined()
  }))

test("partial observations retain unknown targets; generation conflicts and foreign Libraries are rejected", () =>
  temporary(async (root) => {
    const selected = fixture("partial")
    const distribution = createLocalDistribution({ root })
    await accept(root, 1, [selected.manifest])
    await distribution.acceptTargets({ ...binding, generation: 2, complete: false, targets: [] })
    expect((await distribution.readTargets(binding)).targets).toHaveLength(1)
    await expect(
      distribution.acceptTargets({ ...binding, generation: 2, complete: true, targets: [] }),
    ).rejects.toMatchObject({ code: "OBSERVATION_CONFLICT" })
    expect(
      (await distribution.acceptTargets({ ...binding, generation: 1, complete: true, targets: [] }))
        .accepted,
    ).toBe(false)
    expect(await distribution.listBindings()).toEqual([binding])
    await distribution.acceptTargets({
      ...binding,
      generation: 3,
      complete: false,
      targets: [],
      scopeBlocked: true,
    })
    expect((await distribution.readLocalView(binding)).entries).toEqual([])
    await expect(
      distribution.acceptTargets({
        ...binding,
        library_id: currentId(999),
        generation: 1,
        complete: true,
        targets: [target(selected.manifest)],
      }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" })
  }))

test("producer references protect in-flight installation and transfer to client candidates without copying", () =>
  temporary(async (root) => {
    const selected = fixture("handoff"),
      distribution = createLocalDistribution({ root })
    let reservation = ""
    await distribution.withProduction(
      { instance_id: "service_producer", pid: process.pid },
      async () => {
        await storeRun(root, writeArtifactFiles(selected.manifest, selected.files))
        expect(
          (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
        ).toEqual([])
        reservation = (
          await distribution.reserve({
            ...binding,
            instance_id: "handoff_client",
            pid: process.pid,
            artifacts: [selected.manifest.snapshot_id],
          })
        ).reservation_id
      },
    )
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
    ).toEqual([])
    await distribution.commit({ instance_id: "handoff_client", reservation_id: reservation })
    const more = await distribution.reserve({
      ...binding,
      instance_id: "handoff_client",
      pid: process.pid,
      artifacts: [],
    })
    await distribution.release({
      instance_id: "handoff_client",
      reservation_id: more.reservation_id,
    })
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
    ).toEqual([])
  }))

test("expired unaccepted candidates clear atomically while previously accepted pins survive", () =>
  temporary(async (root) => {
    const selected = fixture("deadline"),
      distribution = createLocalDistribution({ root })
    await install(root, selected)
    const accepted = await distribution.reserve({
      ...binding,
      instance_id: "deadline_client",
      pid: process.pid,
      artifacts: [selected.manifest.snapshot_id],
    })
    await distribution.commit({
      instance_id: "deadline_client",
      reservation_id: accepted.reservation_id,
    })
    const candidate = await distribution.reserve({
      ...binding,
      instance_id: "deadline_client",
      pid: process.pid,
      artifacts: [selected.manifest.snapshot_id],
    })
    updateInstance(root, "deadline_client", (value) => ({
      ...value,
      reservations: {
        [candidate.reservation_id]: { artifacts: [selected.manifest.snapshot_id], expires_at: 1 },
      },
    }))
    await expect(
      distribution.commit({
        instance_id: "deadline_client",
        reservation_id: candidate.reservation_id,
      }),
    ).rejects.toMatchObject({ code: "RESERVATION_EXPIRED" })
    await expect(
      distribution.commit({
        instance_id: "deadline_client",
        reservation_id: candidate.reservation_id,
      }),
    ).rejects.toMatchObject({ code: "RESERVATION_MISSING" })
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
    ).toEqual([])
  }))

test("raw acquisition cache shares producer and management protection and releases bytes after cancellation", () =>
  temporary(async (root) => {
    const distribution = createLocalDistribution({ root }),
      cacheRoot = join(root, "cache"),
      first = bytes("cached source bytes"),
      second = bytes("a different raw source")
    const firstHash = hash(first),
      secondHash = hash(second)
    const write = (sha256: string, content: Uint8Array) =>
      storeRun(
        root,
        Effect.gen(function* () {
          yield* (yield* Store).writeBytes(acquisitionObjectKey(sha256), content)
        }),
      )
    await expect(
      distribution.withProduction(
        { instance_id: "cancelled_producer", pid: process.pid },
        async () => {
          await write(firstHash, first)
          const result = await distribution.collect({
            acquisition_root: cacheRoot,
            max_acquisition_bytes: 0,
            recovery_ms: 0,
          })
          expect(result.acquisition.candidates).toEqual([])
          throw new Error("cancelled")
        },
      ),
    ).rejects.toThrow("cancelled")
    const cleared = await distribution.collect({
      acquisition_root: cacheRoot,
      max_acquisition_bytes: 0,
      recovery_ms: 0,
    })
    expect(cleared.acquisition.candidates).toEqual([firstHash])
    expect(readdirSync(join(cacheRoot, "acquisition", "blobs"))).toEqual([])
    await distribution.withProduction(
      { instance_id: "source_producer", pid: process.pid },
      async () => {
        await write(firstHash, first)
        await write(secondHash, second)
        await write(secondHash, second)
      },
    )
    const management = new DatabaseSync(join(root, "state.sqlite"))
    try {
      management
        .prepare("INSERT INTO shared_local_records(key,category,payload) VALUES (?,'dispatch',?)")
        .run(
          "operations/unique/intent.json",
          JSON.stringify({ sha256: firstHash, outcome: "unknown" }),
        )
    } finally {
      management.close()
    }
    const protectedResult = await distribution.collect({
      acquisition_root: cacheRoot,
      max_acquisition_bytes: 0,
      recovery_ms: 0,
    })
    expect(protectedResult.acquisition.candidates).toEqual([secondHash])
    expect(readFileSync(join(cacheRoot, acquisitionObjectKey(firstHash)))).toEqual(
      Buffer.from(first),
    )
    expect(readdirSync(join(cacheRoot, "acquisition", "blobs"))).toEqual([firstHash])
  }))

test("live and suspended clients are never expired by age; confirmed exit permits bounded recovery", () =>
  temporary(async (root) => {
    const selected = fixture("sleep"),
      distribution = createLocalDistribution({ root })
    await install(root, selected)
    const client = worker(root, "console.log('live');process.stdin.resume()", true)
    await line(client, "live")
    try {
      const reserved = await distribution.reserve({
        ...binding,
        instance_id: "sleeping_client",
        pid: client.child.pid!,
        artifacts: [selected.manifest.snapshot_id],
      })
      await distribution.commit({
        instance_id: "sleeping_client",
        reservation_id: reserved.reservation_id,
      })
      updateInstance(root, "sleeping_client", (value) => ({ ...value, updated_at: 0 }))
      if (process.platform !== "win32") client.child.kill("SIGSTOP")
      expect(
        (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
      ).toEqual([])
    } finally {
      if (process.platform !== "win32") client.child.kill("SIGCONT")
      client.child.kill("SIGTERM")
      await client.done
    }
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 60_000 })).candidates,
    ).toEqual([])
    updateInstance(root, "sleeping_client", (value) => {
      expect(value.closed_at).toBeGreaterThan(Date.now() - 10_000)
      return { ...value, closed_at: Date.now() - 60_001 }
    })
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 60_000 })).candidates,
    ).toEqual([selected.manifest.snapshot_id])
    await expect(
      distribution.readInstalled({ ...binding, artifact_id: selected.manifest.snapshot_id }),
    ).rejects.toMatchObject({ code: "SNAPSHOT_MISSING" })
  }))

test("real competing processes serialize reservation and GC; a successful pin never names retired bytes", () =>
  temporary(async (root) => {
    const selected = fixture("concurrent")
    await install(root, selected)
    const locker = worker(
      root,
      "import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(root+'/distribution.sqlite');db.exec('BEGIN IMMEDIATE');console.log('locked');process.stdin.once('data',()=>{db.exec('COMMIT');db.close()})",
      true,
    )
    await line(locker, "locked")
    const candidate = worker(
      root,
      `console.log('started');try{const value=await distribution.reserve({...binding,instance_id:'race_client',pid:process.pid,artifacts:[${JSON.stringify(selected.manifest.snapshot_id)}]});await distribution.commit({instance_id:'race_client',reservation_id:value.reservation_id});console.log('pinned')}catch(error){console.log(error.code)}`,
    )
    const collector = worker(
      root,
      "console.log('started');console.log(JSON.stringify(await distribution.collect({max_unreferenced:0,recovery_ms:86400000})))",
    )
    await Promise.all([line(candidate, "started"), line(collector, "started")])
    locker.child.stdin!.end("release")
    await locker.done
    const [reserved, collected] = await Promise.all([candidate.done, collector.done])
    expect(reserved.exit, reserved.errors).toBe(0)
    expect(collected.exit, collected.errors).toBe(0)
    if (reserved.output.includes("pinned"))
      expect(existsSync(join(root, artifactManifestKey(selected.manifest.snapshot_id)))).toBe(true)
    else {
      expect(reserved.output).toContain("SNAPSHOT_MISSING")
      expect(existsSync(join(root, artifactManifestKey(selected.manifest.snapshot_id)))).toBe(false)
    }
  }))

test("projection resumes after a killed symlink publisher and leaves a foreign file untouched", () =>
  temporary(async (root) => {
    const selected = fixture("projection"),
      distribution = createLocalDistribution({ root })
    await install(root, selected)
    await accept(root, 1, [selected.manifest])
    await publish(root, selected.manifest)
    const crashed = worker(
      root,
      "import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';const original=fs.symlinkSync;fs.symlinkSync=(...args)=>{original(...args);process.kill(process.pid,'SIGKILL')};syncBuiltinESMExports();await distribution.projectDefaults(binding)",
    )
    expect((await crashed.done).signal).toBe("SIGKILL")
    const recovered = await distribution.projectDefaults(binding)
    expect(recovered.conflicts).toEqual([])
    const link = join(
      recovered.root,
      selected.manifest.record.alias + "-" + hash(selected.manifest.record.id).slice(0, 12),
    )
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    const other = fixture("foreign")
    await install(root, other)
    await accept(root, 2, [selected.manifest, other.manifest])
    await publish(root, other.manifest)
    const foreign = join(
      recovered.root,
      other.manifest.record.alias + "-" + hash(other.manifest.record.id).slice(0, 12),
    )
    writeFileSync(foreign, "user-authored native file")
    expect((await distribution.projectDefaults(binding)).conflicts).toEqual([foreign])
    expect(readFileSync(foreign, "utf8")).toBe("user-authored native file")
  }))

test("unfinished management operations and actual lagging S protect their artifacts", () =>
  temporary(async (root) => {
    const selected = fixture("management"),
      distribution = createLocalDistribution({ root })
    await install(root, selected)
    const management = new DatabaseSync(join(root, "state.sqlite"))
    try {
      management
        .prepare("INSERT INTO shared_local_records(key,category,payload) VALUES (?,'dispatch',?)")
        .run(
          "operations/fixture/pending.json",
          JSON.stringify({ snapshot_id: selected.manifest.snapshot_id, outcome: "unknown" }),
        )
    } finally {
      management.close()
    }
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
    ).toEqual([])
    const db = new DatabaseSync(join(root, "state.sqlite"))
    try {
      db.prepare("UPDATE shared_local_records SET retired=1 WHERE key=?").run(
        "operations/fixture/pending.json",
      )
    } finally {
      db.close()
    }
    await accept(root, 1, [selected.manifest])
    await publish(root, selected.manifest)
    await distribution.projectDefaults(binding)
    await distribution.acceptTargets({ ...binding, generation: 2, complete: true, targets: [] })
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
    ).toEqual([])
    await distribution.projectDefaults(binding)
    expect(
      (await distribution.collect({ max_unreferenced: 0, recovery_ms: 0 })).candidates,
    ).toEqual([selected.manifest.snapshot_id])
  }))
