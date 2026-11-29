import { createHash, randomUUID } from "node:crypto"
import { AsyncLocalStorage } from "node:async_hooks"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  lstatSync,
  readdirSync,
  readlinkSync,
  symlinkSync,
  renameSync,
  chmodSync,
  realpathSync,
  openSync,
  closeSync,
  fsyncSync,
} from "node:fs"
import { basename, dirname, isAbsolute, join, resolve, relative, sep } from "node:path"
import { createRequire } from "node:module"
import { spawn, spawnSync } from "node:child_process"
import type { DatabaseSync } from "node:sqlite"
import { Schema } from "effect"
import {
  artifactFileKey,
  artifactLocal,
  artifactManifestKey,
  type LocalArtifact,
} from "./artifact-files.ts"
import {
  ContentRecordSchema,
  SnapshotSchema,
  fail,
  property,
  type ContentRecord,
  type Snapshot,
} from "./model.ts"
import { selectionSnapshotIdentityInput } from "./snapshot-identity.ts"
import { DEFAULT_CACHE_CAPACITY } from "./cache-retention-model.ts"

export type DistributionBinding = { readonly scope: string; readonly library_id: string }
export type DistributionTarget = { readonly record: ContentRecord; readonly target: string }
export type InstalledArtifact = {
  readonly manifest: Snapshot
  readonly local: LocalArtifact
  readonly local_files_ready: boolean
}
export type LocalViewEntry = {
  readonly id: string
  readonly record: ContentRecord
  readonly local: LocalArtifact
  readonly requires: readonly { readonly id: string; readonly local: LocalArtifact }[]
}
export type LocalView = DistributionBinding & {
  readonly version: 1
  readonly generation: number
  readonly revision: string
  readonly entries: readonly LocalViewEntry[]
  readonly projection_root: string
  readonly pending: readonly string[]
  readonly failed: readonly { readonly id: string; readonly reason: string }[]
}
type TargetEvidence = { id: string; target: string; generation: number }
type Serving = {
  artifact_id: string
  target: string
  target_generation: number
  required_targets: TargetEvidence[]
  requires: { id: string; artifact_id: string }[]
}
type Target = DistributionTarget & {
  generation: number
  denied: boolean
  serving?: Serving
  failure?: string
}
type OwnedLink = { target: string | null; previous?: string }
type Index = {
  generation: number
  blocked: boolean
  targets: Target[]
  links: Record<string, OwnedLink>
}
type AcquisitionReference = { cache_root: string; sha256: string }
type Reservation = {
  artifacts: string[]
  expires_at: number | null
  acquisitions?: AcquisitionReference[]
}
type Instance = {
  id: string
  kind: "client" | "producer"
  pid: number
  process_identity: string | null
  updated_at: number
  closed_at: number | null
  pins: string[]
  reservations: Record<string, Reservation>
}
type Production = {
  root: string
  instance_id: string
  reservation_id: string
  pid: number
  identity: string | null
  protected: Set<string>
  acquisitions: Set<string>
}
const productions = new AsyncLocalStorage<Production>()
const implicitProductions = new Map<string, Production>()
const emptyIndex = (): Index => ({ generation: 0, blocked: false, targets: [], links: {} })
const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")
const unique = (items: readonly string[]) => [...new Set(items)].sort()
const eligible = (target: Target) =>
  !target.denied &&
  target.record.enabled &&
  target.record.default_context === true &&
  target.record.kind !== "prompt"
const validId = (id: string) => /^s_[a-f0-9]{64}$/u.test(id)
const missing = (error: unknown) => property(error).code === "ENOENT"
const currentFormat = 1
const DAY = 24 * 60 * 60 * 1000
const requireBuiltin = createRequire(import.meta.url)

function bindingKey(binding: DistributionBinding): string {
  if (
    !binding.scope ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(binding.library_id)
  )
    throw fail(
      "INVALID_ARGUMENT",
      "An exact authenticated scope and canonical Library are required.",
    )
  return digest(JSON.stringify([binding.scope, binding.library_id]))
}
function safeInteger(value: number, name: string, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum)
    throw fail("INVALID_ARGUMENT", "Invalid " + name + ".")
}
function instanceId(id: string) {
  if (!/^[a-zA-Z0-9_-]{8,128}$/u.test(id))
    throw fail("INVALID_ARGUMENT", "Invalid local instance identity.")
}
function processIdentity(pid: number): {
  state: "live" | "dead" | "unknown"
  identity: string | null
} {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return { state: property(error).code === "ESRCH" ? "dead" : "unknown", identity: null }
  }
  if (process.platform === "linux") {
    try {
      const text = readFileSync("/proc/" + pid + "/stat", "utf8")
      const fields = text.slice(text.lastIndexOf(")") + 2).split(" ")
      const start = fields[19]
      return { state: "live", identity: start ? "linux:" + start : null }
    } catch {
      return { state: "unknown", identity: null }
    }
  }
  const result = spawnSync("/bin/ps", ["-p", String(pid), "-o", "lstart="], {
    stdio: ["ignore", "pipe", "ignore"],
    encoding: "utf8",
    timeout: 2000,
  })
  const start = result.stdout?.trim()
  return result.status === 0 && start
    ? { state: "live", identity: process.platform + ":" + start }
    : { state: "unknown", identity: null }
}
function decodeIndex(text: unknown): Index {
  if (typeof text !== "string") throw fail("STATE_CORRUPT", "Invalid local distribution index.")
  const value = property(JSON.parse(text))
  safeInteger(Number(value.generation), "stored generation")
  if (
    typeof value.blocked !== "boolean" ||
    !Array.isArray(value.targets) ||
    typeof value.links !== "object" ||
    value.links === null
  )
    throw fail("STATE_CORRUPT", "Invalid local distribution index.")
  const targets = value.targets.map((raw) => {
    const target = property(raw)
    const record = Schema.decodeUnknownSync(ContentRecordSchema)(target.record)
    if (
      typeof target.target !== "string" ||
      typeof target.denied !== "boolean" ||
      !Number.isSafeInteger(target.generation) ||
      (target.failure !== undefined && typeof target.failure !== "string")
    )
      throw fail("STATE_CORRUPT", "Invalid local target.")
    const serving = target.serving
    if (serving !== undefined) {
      const saved = property(serving)
      if (
        typeof saved.artifact_id !== "string" ||
        !validId(saved.artifact_id) ||
        typeof saved.target !== "string" ||
        !Number.isSafeInteger(saved.target_generation) ||
        !Array.isArray(saved.required_targets) ||
        saved.required_targets.some((raw) => {
          const item = property(raw)
          return (
            typeof item.id !== "string" ||
            typeof item.target !== "string" ||
            !Number.isSafeInteger(item.generation)
          )
        }) ||
        !Array.isArray(saved.requires) ||
        saved.requires.some((raw) => {
          const item = property(raw)
          return (
            typeof item.id !== "string" ||
            typeof item.artifact_id !== "string" ||
            !validId(item.artifact_id)
          )
        })
      )
        throw fail("STATE_CORRUPT", "Invalid serving reference.")
    }
    return {
      record,
      target: target.target,
      generation: Number(target.generation),
      denied: target.denied,
      ...(serving === undefined ? {} : { serving: serving as Serving }),
      ...(target.failure === undefined ? {} : { failure: target.failure as string }),
    }
  })
  const links = property(value.links)
  if (
    Object.entries(links).some(([name, raw]) => {
      const item = property(raw)
      return (
        (item.target !== null && typeof item.target !== "string") ||
        (item.previous !== undefined && typeof item.previous !== "string") ||
        !/^[a-zA-Z0-9_.-]+$/u.test(name) ||
        name === "." ||
        name === ".."
      )
    })
  )
    throw fail("STATE_CORRUPT", "Invalid projection ownership.")
  return {
    generation: Number(value.generation),
    blocked: value.blocked,
    targets,
    links: links as Record<string, OwnedLink>,
  }
}
function decodeInstance(text: unknown): Instance {
  if (typeof text !== "string") throw fail("STATE_CORRUPT", "Invalid instance references.")
  const value = property(JSON.parse(text))
  if (
    typeof value.id !== "string" ||
    !["client", "producer"].includes(String(value.kind)) ||
    !Number.isSafeInteger(value.pid) ||
    !Number.isSafeInteger(value.updated_at) ||
    (value.closed_at !== null && !Number.isSafeInteger(value.closed_at)) ||
    (value.process_identity !== null && typeof value.process_identity !== "string") ||
    !Array.isArray(value.pins) ||
    value.pins.some((id) => typeof id !== "string" || !validId(id)) ||
    typeof value.reservations !== "object" ||
    value.reservations === null ||
    Object.values(value.reservations).some((raw) => {
      const reservation = property(raw)
      return (
        !Array.isArray(reservation.artifacts) ||
        reservation.artifacts.some((id) => typeof id !== "string" || !validId(id)) ||
        (reservation.expires_at !== null && !Number.isSafeInteger(reservation.expires_at)) ||
        (value.kind === "client" &&
          (reservation.expires_at === null || reservation.acquisitions !== undefined)) ||
        (reservation.acquisitions !== undefined &&
          (!Array.isArray(reservation.acquisitions) ||
            reservation.acquisitions.some((raw) => {
              const item = property(raw)
              return (
                typeof item.cache_root !== "string" ||
                !isAbsolute(item.cache_root) ||
                typeof item.sha256 !== "string" ||
                !/^[a-f0-9]{64}$/u.test(item.sha256)
              )
            })))
      )
    })
  )
    throw fail("STATE_CORRUPT", "Invalid instance references.")
  return value as Instance
}
function syncDirectory(directory: string) {
  if (process.platform === "win32") return
  const fd = openSync(directory, "r")
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
function actualLink(filename: string): { exists: boolean; target?: string } {
  try {
    if (!lstatSync(filename).isSymbolicLink()) return { exists: true }
    const raw = readlinkSync(filename)
    const target = raw.startsWith("\\\\?\\") ? raw.slice(4) : raw
    return { exists: true, target: resolve(dirname(filename), target) }
  } catch (error) {
    if (!missing(error)) throw error
    return { exists: false }
  }
}
function inspectArtifact(
  root: string,
  input: DistributionBinding & { artifact_id: string; complete?: boolean },
  verification: "files" | "presence" = "files",
): InstalledArtifact {
  const location = join(root, artifactManifestKey(input.artifact_id))
  if (!existsSync(location))
    throw fail(
      "SNAPSHOT_MISSING",
      "The selected artifact is unavailable; select current content again.",
      { artifact_id: input.artifact_id, next: "reselect_current" },
    )
  if (!lstatSync(location).isFile() || lstatSync(location).isSymbolicLink())
    throw fail("STATE_CORRUPT", "Artifact manifest must be a real file.")
  const manifest = Schema.decodeUnknownSync(SnapshotSchema, { onExcessProperty: "error" })(
    JSON.parse(readFileSync(location, "utf8")),
  )
  if (
    manifest.snapshot_id !== input.artifact_id ||
    manifest.scope !== input.scope ||
    manifest.record.locator.type !== "shared_skill" ||
    manifest.record.locator.library_id !== input.library_id ||
    "s_" + digest(selectionSnapshotIdentityInput(manifest)) !== manifest.snapshot_id
  )
    throw fail("STATE_CORRUPT", "Artifact identity, Library or scope does not match.")
  const local = artifactLocal(root, manifest)
  if (!existsSync(local.directory))
    throw fail("SNAPSHOT_MISSING", "Artifact directory is unavailable.")
  if (
    !lstatSync(local.directory).isDirectory() ||
    lstatSync(local.directory).isSymbolicLink() ||
    realpathSync(local.directory) !==
      join(realpathSync(root), "packages", input.artifact_id, "tree")
  )
    throw fail("STATE_CORRUPT", "Artifact content must use real directories within its Store.")
  if (verification === "presence") {
    const entry = manifest.files.find((file) => file.path === manifest.entrypoint)
    const filename = join(root, artifactFileKey(manifest.snapshot_id, manifest.entrypoint))
    if (!entry || !existsSync(filename))
      throw fail("SNAPSHOT_MISSING", "The selected artifact entry is unavailable.")
    const stat = lstatSync(filename)
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size !== entry.bytes ||
      (process.platform !== "win32" && Boolean(stat.mode & 0o222)) ||
      realpathSync(filename) !== join(realpathSync(local.directory), manifest.entrypoint)
    )
      throw fail("STATE_CORRUPT", "The selected artifact entry is not its installed real file.")
    // Only serving references carry the completed installation proof. This
    // path checks its continued presence, never creates new readiness proof.
    return { manifest, local, local_files_ready: input.complete === true }
  }
  const paths = new Set<string>()
  let complete = true
  let entry = false
  for (const file of manifest.files) {
    const filename = join(root, artifactFileKey(manifest.snapshot_id, file.path))
    if (
      paths.has(file.path) ||
      !Number.isSafeInteger(file.bytes) ||
      file.bytes < 0 ||
      !/^[a-f0-9]{64}$/u.test(file.sha256)
    )
      throw fail("STATE_CORRUPT", "Artifact manifest has an invalid file.")
    paths.add(file.path)
    try {
      const stat = lstatSync(filename)
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        realpathSync(filename) !== join(realpathSync(local.directory), file.path) ||
        stat.size !== file.bytes ||
        (process.platform !== "win32" && Boolean(stat.mode & 0o222)) ||
        Boolean(stat.mode & 0o111) !== (file.mode === "100755") ||
        digest(readFileSync(filename)) !== file.sha256
      )
        throw fail(
          "STATE_CORRUPT",
          "Artifact bytes, path or execution mode differ from their manifest.",
          { path: file.path },
        )
      if (file.path === manifest.entrypoint) entry = true
    } catch (error) {
      if (!missing(error)) throw error
      complete = false
    }
  }
  if (!entry || (input.complete === true && !complete))
    throw fail("SNAPSHOT_MISSING", "The requested artifact installation is incomplete.", {
      artifact_id: input.artifact_id,
      next: "prepare",
    })
  return { manifest, local, local_files_ready: complete }
}
function sealTree(directory: string) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name)
    if (entry.isDirectory()) sealTree(filename)
  }
  chmodSync(directory, 0o555)
}
async function retireToTrash(path: string): Promise<boolean> {
  const command = process.platform === "darwin" ? "/usr/bin/trash" : "gio"
  const args = process.platform === "darwin" ? [path] : ["trash", path]
  if (!["darwin", "linux"].includes(process.platform)) return false
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore", timeout: 10000 })
    child.once("error", () => resolve(false))
    child.once("close", (code) => resolve(code === 0 && !existsSync(path)))
  })
}

function distributionTransaction<T>(
  root: string,
  write: boolean,
  action: (database: DatabaseSync | undefined) => T,
): T {
  const databasePath = join(root, "distribution.sqlite")
  if (!write && !existsSync(databasePath)) return action(undefined)
  if (write) mkdirSync(root, { recursive: true, mode: 0o700 })
  const { DatabaseSync }: typeof import("node:sqlite") = requireBuiltin("node:sqlite")
  const database = new DatabaseSync(databasePath, { readOnly: !write })
  try {
    database.exec("PRAGMA busy_timeout=10000")
    if (write) {
      database.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; BEGIN IMMEDIATE")
      database.exec(
        "CREATE TABLE IF NOT EXISTS distribution_format(version INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS scopes(id TEXT PRIMARY KEY,scope TEXT NOT NULL,library_id TEXT NOT NULL,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS instances(id TEXT PRIMARY KEY,payload TEXT NOT NULL);",
      )
      const format = database.prepare("SELECT version FROM distribution_format").get()
      if (format === undefined)
        database.prepare("INSERT INTO distribution_format VALUES (?)").run(currentFormat)
      else if (format.version !== currentFormat)
        throw fail("STATE_CUTOVER_REQUIRED", "Unsupported local distribution format.")
    } else {
      database.exec("BEGIN")
      const format = database.prepare("SELECT version FROM distribution_format").get()
      if (format?.version !== currentFormat)
        throw fail("STATE_CUTOVER_REQUIRED", "Unsupported local distribution format.")
    }
    const result = action(database)
    database.exec("COMMIT")
    return result
  } catch (error) {
    try {
      database.exec("ROLLBACK")
    } catch {}
    throw error
  } finally {
    database.close()
  }
}
function readInstance(database: DatabaseSync, id: string): Instance | undefined {
  instanceId(id)
  const row = database.prepare("SELECT payload FROM instances WHERE id=?").get(id)
  return row === undefined ? undefined : decodeInstance(row.payload)
}
function writeInstance(database: DatabaseSync, value: Instance) {
  database
    .prepare(
      "INSERT INTO instances(id,payload) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
    )
    .run(value.id, JSON.stringify(value))
}
function registerProduction(
  production: Production,
  artifact?: string,
  acquisition?: AcquisitionReference,
) {
  distributionTransaction(production.root, true, (database) => {
    if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
    const prior = readInstance(database, production.instance_id)
    if (
      prior &&
      (prior.kind !== "producer" ||
        prior.pid !== production.pid ||
        prior.process_identity !== production.identity)
    )
      throw fail("INSTANCE_ID_CONFLICT", "Preparation identity belongs to another process.")
    const artifacts = unique([
      ...(prior?.reservations[production.reservation_id]?.artifacts ?? []),
      ...(artifact ? [artifact] : []),
    ])
    const acquisitions = [
      ...new Map(
        [
          ...(prior?.reservations[production.reservation_id]?.acquisitions ?? []),
          ...(acquisition ? [acquisition] : []),
        ].map((item) => [JSON.stringify(item), item]),
      ).values(),
    ]
    writeInstance(database, {
      id: production.instance_id,
      kind: "producer",
      pid: production.pid,
      process_identity: production.identity,
      updated_at: Date.now(),
      closed_at: null,
      pins: [],
      reservations: {
        ...prior?.reservations,
        [production.reservation_id]: { artifacts, acquisitions, expires_at: null },
      },
    })
  })
}

/** Store producers register before the first package file exists. They share the
 * same barrier as acceptance and GC, while acquisition itself holds no lock. */
function productionFor(root: string): Production {
  const directory = resolve(root)
  let production = productions.getStore()
  if (production && production.root !== directory)
    throw fail("INVALID_ARGUMENT", "Preparation used a different content Store.")
  if (!production) {
    production = implicitProductions.get(directory)
    if (!production) {
      const identity = processIdentity(process.pid).identity
      production = {
        root: directory,
        instance_id: "producer_" + digest(JSON.stringify([process.pid, identity])).slice(0, 40),
        reservation_id: "process",
        pid: process.pid,
        identity,
        protected: new Set(),
        acquisitions: new Set(),
      }
      implicitProductions.set(directory, production)
    }
  }
  return production
}
export function protectArtifactProduction(root: string, artifact: string): void {
  if (!validId(artifact)) throw fail("INVALID_ARGUMENT", "Invalid artifact identity.")
  const production = productionFor(root),
    directory = production.root
  if (production.protected.has(artifact)) return
  const retired = join(directory, "retired")
  if (
    !existsSync(join(directory, "packages", artifact)) &&
    existsSync(retired) &&
    readdirSync(retired).length >= 64
  )
    throw fail("LOCAL_RETIREMENT_BLOCKED", "Finish safe retirement before preparing more content.")
  registerProduction(production, artifact)
  production.protected.add(artifact)
}

/** Existing packages read by a service job need the same in-flight handoff as
 * newly written packages. Ordinary metadata reads remain side-effect free. */
export function protectArtifactRead(root: string, artifact: string): void {
  if (productions.getStore() !== undefined) protectArtifactProduction(root, artifact)
}

export function protectAcquisitionProduction(
  root: string,
  cacheRoot: string,
  sha256: string,
  read = false,
): void {
  if (read && productions.getStore() === undefined) return
  if (!/^[a-f0-9]{64}$/u.test(sha256) || !isAbsolute(cacheRoot))
    throw fail("INVALID_ARGUMENT", "Invalid acquisition cache identity.")
  const production = productionFor(root),
    acquisition = { cache_root: resolve(cacheRoot), sha256 },
    key = JSON.stringify(acquisition)
  if (production.acquisitions.has(key)) return
  const retired = join(acquisition.cache_root, "acquisition", "retired")
  if (
    !existsSync(join(acquisition.cache_root, "acquisition", "blobs", sha256)) &&
    existsSync(retired) &&
    readdirSync(retired).length >= 64
  )
    throw fail(
      "LOCAL_RETIREMENT_BLOCKED",
      "Finish safe acquisition-cache retirement before preparing more content.",
    )
  registerProduction(production, undefined, acquisition)
  production.acquisitions.add(key)
}

/** One local index and OS transaction barrier. No network and no private loop. */
export function createLocalDistribution(options: { readonly root: string }) {
  if (!isAbsolute(options.root))
    throw fail("INVALID_ARGUMENT", "Distribution root must be absolute.")
  const root = resolve(options.root)
  const projectionRoot = (binding: DistributionBinding) =>
    join(root, "roots", "default", bindingKey(binding))
  function transaction<T>(write: boolean, action: (database: DatabaseSync | undefined) => T): T {
    return distributionTransaction(root, write, action)
  }
  function load(database: DatabaseSync | undefined, binding: DistributionBinding): Index {
    const id = bindingKey(binding)
    const row = database
      ?.prepare("SELECT payload FROM scopes WHERE id=? AND scope=? AND library_id=?")
      .get(id, binding.scope, binding.library_id)
    return row === undefined ? emptyIndex() : decodeIndex(row.payload)
  }
  function save(database: DatabaseSync, binding: DistributionBinding, state: Index) {
    database
      .prepare(
        "INSERT INTO scopes(id,scope,library_id,payload) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      )
      .run(bindingKey(binding), binding.scope, binding.library_id, JSON.stringify(state))
  }
  function view(binding: DistributionBinding, state: Index): LocalView {
    const entries: LocalViewEntry[] = [],
      pending: string[] = [],
      failed: { id: string; reason: string }[] = []
    if (!state.blocked)
      for (const target of state.targets) {
        if (!eligible(target)) continue
        if (target.failure !== undefined)
          failed.push({ id: target.record.id, reason: target.failure })
        if (target.serving === undefined) {
          pending.push(target.record.id)
          continue
        }
        try {
          const installed = inspectArtifact(
            root,
            { ...binding, artifact_id: target.serving.artifact_id, complete: true },
            "presence",
          )
          if (installed.manifest.record.id !== target.record.id)
            throw fail("STATE_CORRUPT", "Serving identity differs from target.")
          const requires = target.serving.requires.map((required) => {
            const accepted = state.targets.find((item) => item.record.id === required.id)
            if (
              !accepted ||
              accepted.denied ||
              !accepted.record.enabled ||
              accepted.record.kind !== "skill"
            )
              throw fail("REQUIRES_UNAVAILABLE", "A Required target is no longer accepted.")
            const child = inspectArtifact(
              root,
              { ...binding, artifact_id: required.artifact_id, complete: true },
              "presence",
            )
            if (child.manifest.record.id !== required.id)
              throw fail("STATE_CORRUPT", "Required identity differs from its binding.")
            return { id: required.id, local: child.local }
          })
          entries.push({
            id: target.record.id,
            record: installed.manifest.record,
            local: installed.local,
            requires,
          })
        } catch (error) {
          if (!failed.some((item) => item.id === target.record.id))
            failed.push({
              id: target.record.id,
              reason: String(property(error).code ?? "ARTIFACT_UNAVAILABLE"),
            })
        }
      }
    entries.sort((a, b) => a.id.localeCompare(b.id))
    return {
      version: 1,
      ...binding,
      generation: state.generation,
      revision: digest(JSON.stringify(entries)),
      entries,
      projection_root: projectionRoot(binding),
      pending,
      failed,
    }
  }
  function instance(database: DatabaseSync, id: string): Instance | undefined {
    return readInstance(database, id)
  }
  function saveInstance(database: DatabaseSync, value: Instance) {
    writeInstance(database, value)
  }
  const api = {
    async withProduction<T>(
      input: { instance_id: string; pid: number },
      action: () => Promise<T>,
    ): Promise<T> {
      instanceId(input.instance_id)
      if (input.pid !== process.pid)
        throw fail("INVALID_ARGUMENT", "A preparation must belong to its executing process.")
      const production: Production = {
        root,
        ...input,
        reservation_id: randomUUID(),
        identity: processIdentity(input.pid).identity,
        protected: new Set(),
        acquisitions: new Set(),
      }
      registerProduction(production)
      try {
        return await productions.run(production, action)
      } finally {
        transaction(true, (database) => {
          if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
          const prior = instance(database, production.instance_id)
          if (!prior)
            throw fail("RESERVATION_MISSING", "Preparation ownership disappeared before handoff.")
          const reservations = { ...prior.reservations }
          delete reservations[production.reservation_id]
          if (Object.keys(reservations).length === 0)
            database.prepare("DELETE FROM instances WHERE id=?").run(prior.id)
          else saveInstance(database, { ...prior, reservations, updated_at: Date.now() })
        })
      }
    },
    async readLocalView(binding: DistributionBinding): Promise<LocalView> {
      return transaction(false, (database) => view(binding, load(database, binding)))
    },
    async listBindings(): Promise<readonly DistributionBinding[]> {
      return transaction(false, (database) =>
        (
          database
            ?.prepare("SELECT scope,library_id FROM scopes ORDER BY scope,library_id")
            .all() ?? []
        ).map((row) => {
          if (typeof row.scope !== "string" || typeof row.library_id !== "string")
            throw fail("STATE_CORRUPT", "Invalid stored Library binding.")
          const binding = { scope: row.scope, library_id: row.library_id }
          bindingKey(binding)
          return binding
        }),
      )
    },
    async readTargets(binding: DistributionBinding) {
      return transaction(false, (database) => {
        const state = load(database, binding)
        return {
          ...binding,
          generation: state.generation,
          scopeBlocked: state.blocked,
          targets: state.targets,
        }
      })
    },
    async readInstalled(
      input: DistributionBinding & { artifact_id: string; complete?: boolean },
    ): Promise<InstalledArtifact> {
      bindingKey(input)
      return transaction(false, () => inspectArtifact(root, input))
    },
    async acceptTargets(
      input: DistributionBinding & {
        generation: number
        complete: boolean
        targets: readonly DistributionTarget[]
        denied_ids?: readonly string[]
        scopeBlocked?: boolean
      },
    ) {
      safeInteger(input.generation, "observation generation", 1)
      return transaction(true, (database) => {
        if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
        const state = load(database, input)
        if (input.generation < state.generation)
          return {
            accepted: false,
            generation: state.generation,
            revision: view(input, state).revision,
            targets: state.targets,
          }
        const seen = new Set<string>(),
          denied = new Set(input.denied_ids)
        const targets = new Map(
          input.complete ? [] : state.targets.map((target) => [target.record.id, { ...target }]),
        )
        for (const value of input.targets) {
          const record = Schema.decodeUnknownSync(ContentRecordSchema)(value.record)
          if (
            record.locator.type !== "shared_skill" ||
            record.locator.library_id !== input.library_id ||
            seen.has(record.id) ||
            !value.target
          )
            throw fail(
              "INVALID_ARGUMENT",
              "A target must have one exact Library and stable identity.",
            )
          seen.add(record.id)
          const prior = state.targets.find((target) => target.record.id === record.id)
          const next: Target = {
            record,
            target: value.target,
            generation:
              prior?.target === value.target && prior.denied === denied.has(record.id)
                ? prior.generation
                : input.generation,
            denied: denied.has(record.id),
          }
          if (
            prior &&
            eligible(prior) &&
            eligible(next) &&
            JSON.stringify(prior.record.locator) === JSON.stringify(record.locator) &&
            prior.record.kind === record.kind &&
            !state.blocked &&
            input.scopeBlocked !== true
          ) {
            if (prior.serving !== undefined) next.serving = prior.serving
            if (prior.target === value.target && prior.failure !== undefined)
              next.failure = prior.failure
          }
          targets.set(record.id, next)
        }
        for (const id of denied) {
          const target = targets.get(id)
          if (target) {
            const next = { ...target, denied: true, generation: input.generation }
            delete next.serving
            targets.set(id, next)
          }
        }
        const next: Index = {
          ...state,
          generation: input.generation,
          blocked: input.scopeBlocked ?? state.blocked,
          targets: [...targets.values()].sort((a, b) => a.record.id.localeCompare(b.record.id)),
        }
        for (const target of next.targets)
          if (
            next.blocked ||
            !eligible(target) ||
            target.serving?.requires.some((required) => {
              const child = targets.get(required.id)
              return (
                !child || child.denied || !child.record.enabled || child.record.kind !== "skill"
              )
            })
          )
            delete target.serving
        if (input.generation === state.generation) {
          if (JSON.stringify(next) !== JSON.stringify(state))
            throw fail(
              "OBSERVATION_CONFLICT",
              "The same observation generation cannot publish different targets.",
            )
          return {
            accepted: true,
            generation: state.generation,
            revision: view(input, state).revision,
            targets: state.targets,
          }
        }
        save(database, input, next)
        const current = view(input, next)
        return {
          accepted: true,
          generation: next.generation,
          revision: current.revision,
          targets: next.targets,
        }
      })
    },
    async markFailure(
      input: DistributionBinding & {
        id: string
        target: string
        generation: number
        reason: string
      },
    ) {
      if (!input.reason || input.reason.length > 256)
        throw fail("INVALID_ARGUMENT", "A bounded preparation failure code is required.")
      return transaction(true, (database) => {
        if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
        const state = load(database, input),
          target = state.targets.find((item) => item.record.id === input.id)
        if (!target || target.target !== input.target || target.generation !== input.generation)
          return { recorded: false }
        target.failure = input.reason
        save(database, input, state)
        return { recorded: true }
      })
    },
    async publishServing(
      input: DistributionBinding & {
        id: string
        target: string
        generation: number
        artifact_id: string
        requires: readonly { id: string; artifact_id: string }[]
        expected_targets: readonly TargetEvidence[]
      },
    ) {
      const expected = new Map(input.expected_targets.map((item) => [item.id, item]))
      const selectedIds = new Set([input.id, ...input.requires.map((item) => item.id)])
      if (
        expected.size !== input.expected_targets.length ||
        expected.size !== selectedIds.size ||
        [...selectedIds].some((id) => !expected.has(id))
      )
        throw fail(
          "REQUIRES_INCOMPLETE",
          "Publication must bind every root and Required observation.",
        )
      if (
        new Set(input.requires.map((item) => item.id)).size !== input.requires.length ||
        input.requires.some((item) => item.id === input.id)
      )
        throw fail("STATE_CORRUPT", "Repeated Required binding.")
      function admitted(state: Index) {
        const target = state.targets.find((item) => item.record.id === input.id)
        if (
          state.blocked ||
          target === undefined ||
          !eligible(target) ||
          target.target !== input.target ||
          target.generation !== input.generation
        )
          return undefined
        for (const [id, observation] of expected) {
          const current = state.targets.find((item) => item.record.id === id)
          if (
            !current ||
            current.denied ||
            !current.record.enabled ||
            current.target !== observation.target ||
            current.generation !== observation.generation ||
            (id !== input.id && current.record.kind !== "skill")
          )
            return undefined
        }
        return target
      }
      const before = transaction(false, (database) => load(database, input))
      if (!admitted(before)) return { published: false, revision: view(input, before).revision }
      // The producer reservation keeps these packages alive. Full file checks
      // and sealing do not hold the cross-process acceptance/GC barrier.
      const manifests = new Map<string, Snapshot>()
      for (const selected of [
        { id: input.id, artifact_id: input.artifact_id },
        ...input.requires,
      ]) {
        const installed = inspectArtifact(root, {
          ...input,
          artifact_id: selected.artifact_id,
          complete: true,
        })
        if (installed.manifest.record.id !== selected.id)
          throw fail("STATE_CORRUPT", "Prepared artifact belongs to another target.")
        manifests.set(selected.id, installed.manifest)
      }
      const visited = new Set<string>(),
        active = new Set<string>()
      function check(id: string) {
        if (active.has(id)) throw fail("REQUIRES_CYCLE", "Required installation cycle.")
        if (visited.has(id)) return
        const manifest = manifests.get(id)
        if (!manifest)
          throw fail("REQUIRES_INCOMPLETE", "Default installation lacks a Required artifact.", {
            id,
          })
        active.add(id)
        for (const required of manifest.required ?? []) check(required.id)
        active.delete(id)
        visited.add(id)
      }
      check(input.id)
      if (visited.size !== manifests.size)
        throw fail("REQUIRES_INCOMPLETE", "Default binding contains unrelated artifacts.")
      for (const manifest of manifests.values()) sealTree(artifactLocal(root, manifest).directory)
      return transaction(true, (database) => {
        if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
        const state = load(database, input),
          target = admitted(state)
        if (!target) return { published: false, revision: view(input, state).revision }
        for (const [id, manifest] of manifests) {
          const current = state.targets.find((item) => item.record.id === id)!
          if (
            selectionSnapshotIdentityInput(manifest) !==
            selectionSnapshotIdentityInput({ ...manifest, record: current.record })
          )
            throw fail("STATE_CORRUPT", "Prepared artifact differs from its accepted target.")
          const present = inspectArtifact(
            root,
            { ...input, artifact_id: manifest.snapshot_id },
            "presence",
          )
          if (JSON.stringify(present.manifest) !== JSON.stringify(manifest))
            throw fail(
              "STATE_CORRUPT",
              "The verified immutable manifest changed before publication.",
            )
        }
        target.serving = {
          artifact_id: input.artifact_id,
          target: target.target,
          target_generation: target.generation,
          required_targets: input.expected_targets
            .filter((item) => item.id !== input.id)
            .map((item) => ({ ...item })),
          requires: [...input.requires],
        }
        delete target.failure
        save(database, input, state)
        return { published: true, revision: view(input, state).revision }
      })
    },
    async projectDefaults(binding: DistributionBinding) {
      const retired: string[] = []
      const directory = projectionRoot(binding)
      for (let attempt = 0; attempt < 8; attempt++) {
        // Persist ownership intent before touching S. Both old and intended
        // targets remain recognizable after a crash between filesystem steps.
        const plan = transaction(true, (database) => {
          if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
          const state = load(database, binding),
            current = view(binding, state)
          mkdirSync(directory, { recursive: true, mode: 0o700 })
          if (
            !lstatSync(directory).isDirectory() ||
            lstatSync(directory).isSymbolicLink() ||
            realpathSync(directory) !==
              join(realpathSync(root), "roots", "default", bindingKey(binding))
          )
            throw fail(
              "STATE_CORRUPT",
              "The managed projection root is not a real owned directory.",
            )
          const desired = Object.fromEntries(
            current.entries.map((entry) => [
              entry.record.alias.replace(/[^a-zA-Z0-9_.-]/gu, "-") +
                "-" +
                digest(entry.id).slice(0, 12),
              entry.local.directory,
            ]),
          )
          const conflicts: string[] = [],
            names: string[] = [],
            links = { ...state.links }
          for (const name of unique([...Object.keys(state.links), ...Object.keys(desired)])) {
            const filename = join(directory, name),
              wanted = desired[name] ?? null,
              prior = state.links[name],
              actual = actualLink(filename)
            if (
              actual.exists &&
              (!prior ||
                actual.target === undefined ||
                (actual.target !== prior.target && actual.target !== prior.previous))
            ) {
              conflicts.push(filename)
              continue
            }
            names.push(name)
            if (!actual.exists && wanted === null) delete links[name]
            else
              links[name] = {
                target: wanted,
                ...(actual.target !== undefined && actual.target !== wanted
                  ? { previous: actual.target }
                  : {}),
              }
          }
          if (JSON.stringify(links) !== JSON.stringify(state.links))
            save(database, binding, { ...state, links })
          return { revision: current.revision, names, conflicts }
        })
        const result = transaction(true, (database) => {
          if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
          const state = load(database, binding),
            current = view(binding, state)
          if (current.revision !== plan.revision) return undefined
          const changed: string[] = [],
            conflicts = [...plan.conflicts],
            links = { ...state.links }
          for (const name of plan.names) {
            const owner = links[name]
            if (!owner) continue
            const filename = join(directory, name),
              actual = actualLink(filename)
            if (
              actual.exists &&
              (actual.target === undefined ||
                (actual.target !== owner.target && actual.target !== owner.previous))
            ) {
              conflicts.push(filename)
              continue
            }
            if (actual.exists && actual.target === owner.target) {
              links[name] = { target: owner.target }
              continue
            }
            if (actual.exists) {
              const retiredRoot = join(root, "retired-links")
              mkdirSync(retiredRoot, { recursive: true, mode: 0o700 })
              const destination = join(retiredRoot, randomUUID())
              renameSync(filename, destination)
              retired.push(destination)
            }
            if (owner.target !== null) {
              // symlink creation is atomic and does not overwrite a foreign
              // file created outside the cooperating process barrier.
              try {
                symlinkSync(
                  owner.target,
                  filename,
                  process.platform === "win32" ? "junction" : "dir",
                )
              } catch (error) {
                if (property(error).code !== "EEXIST") throw error
                conflicts.push(filename)
                continue
              }
              links[name] = { target: owner.target }
            } else delete links[name]
            changed.push(filename)
          }
          if (changed.length) syncDirectory(directory)
          if (JSON.stringify(links) !== JSON.stringify(state.links))
            save(database, binding, { ...state, links })
          return {
            changed,
            conflicts: unique(conflicts),
            root: directory,
            revision: current.revision,
          }
        })
        if (result) {
          const retainedRoot = join(root, "retired-links")
          if (existsSync(retainedRoot))
            for (const name of readdirSync(retainedRoot)) {
              const path = join(retainedRoot, name)
              if (!retired.includes(path)) retired.push(path)
            }
          const retained: string[] = []
          for (const path of retired) if (!(await retireToTrash(path))) retained.push(path)
          return { ...result, retained }
        }
      }
      throw fail("PROJECTION_BUSY", "Default targets kept changing; retry their owned projection.")
    },
    async reserve(
      input: DistributionBinding & {
        instance_id: string
        pid: number
        bindings?: readonly string[]
        artifacts?: readonly string[]
        candidate_ms?: number
      },
    ) {
      safeInteger(input.pid, "instance PID", 1)
      instanceId(input.instance_id)
      const duration = input.candidate_ms ?? 10 * 60 * 1000
      safeInteger(duration, "candidate acceptance window", 1)
      if (duration > 60 * 60 * 1000)
        throw fail("INVALID_ARGUMENT", "A candidate acceptance window cannot exceed one hour.")
      return transaction(true, (database) => {
        if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
        const current = view(input, load(database, input))
        const identity = processIdentity(input.pid)
        if (identity.state === "dead")
          throw fail("INSTANCE_NOT_RUNNING", "Cannot reserve content for an exited process.")
        const prior = instance(database, input.instance_id)
        if (
          prior &&
          (prior.kind !== "client" ||
            prior.pid !== input.pid ||
            (prior.process_identity !== null &&
              identity.identity !== null &&
              prior.process_identity !== identity.identity))
        )
          throw fail("INSTANCE_ID_CONFLICT", "Instance identity belongs to another process.")
        const artifacts = unique(
          input.artifacts ??
            current.entries.flatMap((entry) => [
              entry.local.artifact_id,
              ...entry.requires.map((child) => child.local.artifact_id),
            ]),
        )
        const pins = unique([...(prior?.pins ?? []), ...(input.bindings ?? [])])
        for (const id of unique([
          ...artifacts,
          ...(input.bindings ?? []).filter((id) => !prior?.pins.includes(id)),
        ]))
          inspectArtifact(root, { ...input, artifact_id: id }, "presence")
        const now = Date.now()
        const reservations = Object.fromEntries(
          Object.entries(prior?.reservations ?? {}).filter(
            ([, item]) => item.expires_at !== null && item.expires_at > now,
          ),
        )
        if (Object.keys(reservations).length >= 64)
          throw fail("RESERVATION_LIMIT", "Release prior reservations before accepting more work.")
        const reservation_id = randomUUID()
        const expires_at = now + duration
        saveInstance(database, {
          id: input.instance_id,
          kind: "client",
          pid: input.pid,
          process_identity: identity.identity,
          updated_at: now,
          closed_at: null,
          pins,
          reservations: { ...reservations, [reservation_id]: { artifacts, expires_at } },
        })
        return { reservation_id, expires_at, view: current, artifacts }
      })
    },
    async commit(input: { instance_id: string; reservation_id: string }) {
      const result = transaction(true, (database) => {
        if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
        const value = instance(database, input.instance_id),
          reservation = value?.reservations[input.reservation_id]
        if (!value || !reservation || value.kind !== "client")
          throw fail("RESERVATION_MISSING", "The candidate reservation is no longer valid.")
        const reservations = { ...value.reservations }
        delete reservations[input.reservation_id]
        if (reservation.expires_at === null || reservation.expires_at <= Date.now()) {
          saveInstance(database, { ...value, reservations })
          return { expired: true as const, pins: value.pins }
        }
        const pins = unique([...value.pins, ...reservation.artifacts])
        saveInstance(database, { ...value, pins, reservations, updated_at: Date.now() })
        return { expired: false as const, pins }
      })
      if (result.expired)
        throw fail(
          "RESERVATION_EXPIRED",
          "The candidate was not accepted before its deadline; reserve and select it again.",
        )
      return { pins: result.pins }
    },
    async release(input: { instance_id: string; reservation_id?: string }) {
      return transaction(true, (database) => {
        if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
        const value = instance(database, input.instance_id)
        if (!value) return { released: false }
        if (input.reservation_id !== undefined) {
          const reservations = { ...value.reservations }
          delete reservations[input.reservation_id]
          saveInstance(database, { ...value, reservations, updated_at: Date.now() })
        } else saveInstance(database, { ...value, closed_at: Date.now(), reservations: {} })
        return { released: true }
      })
    },
    async collect(
      input: {
        recovery_ms?: number
        max_unreferenced?: number
        protected_artifacts?: readonly string[]
        dryRun?: boolean
        acquisition_root?: string
        max_acquisition_bytes?: number
        acquisition_retention_ms?: number
      } = {},
    ) {
      const recovery = input.recovery_ms ?? DAY,
        maximum = input.max_unreferenced ?? 8
      safeInteger(recovery, "recovery window")
      safeInteger(maximum, "unreferenced allowance")
      const acquisitionCapacity = input.max_acquisition_bytes ?? DEFAULT_CACHE_CAPACITY.max_bytes
      const acquisitionRetention =
        input.acquisition_retention_ms ?? DEFAULT_CACHE_CAPACITY.retention_ms
      safeInteger(acquisitionCapacity, "acquisition capacity")
      safeInteger(acquisitionRetention, "acquisition retention")
      if (input.acquisition_root !== undefined && !isAbsolute(input.acquisition_root))
        throw fail("INVALID_ARGUMENT", "The acquisition cache root must be absolute.")
      const acquisitionRoot =
        input.acquisition_root === undefined ? undefined : resolve(input.acquisition_root)
      const retired: string[] = []
      const result = transaction(true, (database) => {
        if (!database) throw fail("STORAGE_ERROR", "Local index is unavailable.")
        const protectedIds = new Set(input.protected_artifacts ?? []),
          protectedAcquisitions = new Set<string>(),
          now = Date.now()
        for (const row of database.prepare("SELECT scope,library_id,payload FROM scopes").all()) {
          if (typeof row.scope !== "string" || typeof row.library_id !== "string")
            throw fail("STATE_CORRUPT", "Invalid stored scope.")
          const binding = { scope: row.scope, library_id: row.library_id },
            state = decodeIndex(row.payload)
          for (const entry of view(binding, state).entries) {
            protectedIds.add(entry.local.artifact_id)
            for (const child of entry.requires) protectedIds.add(child.local.artifact_id)
          }
        }
        const roots = join(root, "roots", "default")
        if (existsSync(roots))
          for (const scope of readdirSync(roots)) {
            const directory = join(roots, scope)
            if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
              continue
            for (const name of readdirSync(directory)) {
              const filename = join(directory, name)
              if (!lstatSync(filename).isSymbolicLink()) continue
              const target = actualLink(filename).target
              if (target === undefined) continue
              const parts = relative(join(root, "packages"), target).split(sep)
              if (parts.length === 2 && parts[1] === "tree" && validId(parts[0] ?? ""))
                protectedIds.add(parts[0]!)
            }
          }
        let unknownManagement = false
        const management = join(root, "state.sqlite")
        if (existsSync(management)) {
          const { DatabaseSync }: typeof import("node:sqlite") = requireBuiltin("node:sqlite")
          const db = new DatabaseSync(management, { readOnly: true })
          try {
            const rows = db
              .prepare(
                "SELECT payload FROM shared_local_records WHERE category='dispatch' AND retired=0",
              )
              .all()
            for (const row of rows) {
              if (typeof row.payload !== "string") {
                unknownManagement = true
                continue
              }
              const text = JSON.stringify(JSON.parse(row.payload))
              for (const match of text.matchAll(/s_[a-f0-9]{64}/gu)) protectedIds.add(match[0])
              for (const match of text.matchAll(/[a-f0-9]{64}/gu))
                protectedAcquisitions.add(match[0])
            }
          } catch {
            unknownManagement = true
          } finally {
            db.close()
          }
        }
        for (const row of database.prepare("SELECT payload FROM instances").all()) {
          const value = decodeInstance(row.payload),
            live = processIdentity(value.pid)
          const confirmedDead =
            live.state === "dead" ||
            (live.state === "live" &&
              live.identity !== null &&
              value.process_identity !== null &&
              live.identity !== value.process_identity)
          // Recovery starts when exit is confirmed, never at the last caller
          // activity. A sleeping live process remains protected indefinitely.
          const closed = value.closed_at ?? (confirmedDead ? now : null)
          const retain = closed === null || now - closed < recovery
          const reservations = Object.fromEntries(
            Object.entries(value.reservations).filter(
              ([, item]) => item.expires_at === null || item.expires_at > now,
            ),
          )
          if (retain) {
            for (const id of [
              ...value.pins,
              ...Object.values(reservations).flatMap((item) => item.artifacts),
            ])
              protectedIds.add(id)
            for (const item of Object.values(reservations).flatMap(
              (item) => item.acquisitions ?? [],
            ))
              if (item.cache_root === acquisitionRoot) protectedAcquisitions.add(item.sha256)
            if (
              !input.dryRun &&
              (closed !== value.closed_at ||
                Object.keys(reservations).length !== Object.keys(value.reservations).length)
            )
              saveInstance(database, { ...value, closed_at: closed, reservations })
          } else if (!input.dryRun)
            database.prepare("DELETE FROM instances WHERE id=?").run(value.id)
        }
        const directory = join(root, "packages")
        const packages = existsSync(directory)
          ? readdirSync(directory)
              .filter(validId)
              .map((id) => ({
                id,
                path: join(directory, id),
                created: lstatSync(join(directory, id)).mtimeMs,
              }))
          : []
        const candidates = packages
          .filter((item) => !protectedIds.has(item.id))
          .sort((a, b) => b.created - a.created)
        const selected = unknownManagement
          ? []
          : candidates.filter((item, index) => index >= maximum || now - item.created > recovery)
        if (!input.dryRun)
          for (const item of selected) {
            const trash = join(root, "retired")
            mkdirSync(trash, { recursive: true, mode: 0o700 })
            const destination = join(trash, item.id + "-" + randomUUID())
            renameSync(item.path, destination)
            retired.push(destination)
          }
        if (retired.length) {
          syncDirectory(directory)
          syncDirectory(join(root, "retired"))
        }
        const acquisitionDirectory =
          acquisitionRoot === undefined ? undefined : join(acquisitionRoot, "acquisition", "blobs")
        const acquired =
          acquisitionDirectory !== undefined && existsSync(acquisitionDirectory)
            ? readdirSync(acquisitionDirectory)
                .flatMap((name) => {
                  const match = /^([a-f0-9]{64})(?:\.[0-9]+\.[a-f0-9-]+\.pending)?$/u.exec(name)
                  if (!match) return []
                  const path = join(acquisitionDirectory, name),
                    stat = lstatSync(path)
                  return stat.isFile() && !stat.isSymbolicLink()
                    ? [
                        {
                          path,
                          sha256: match[1]!,
                          bytes: stat.size,
                          created: stat.mtimeMs,
                          pending: name.endsWith(".pending"),
                        },
                      ]
                    : []
                })
                .sort((a, b) => b.created - a.created)
            : []
        const protectedBytes = acquired
          .filter((item) => protectedAcquisitions.has(item.sha256))
          .reduce((total, item) => total + item.bytes, 0)
        let retainedBytes = protectedBytes,
          retainedCount = 0
        const discarded = acquired.filter((item) => {
          if (protectedAcquisitions.has(item.sha256)) return false
          if (item.pending) return now - item.created > recovery
          if (
            retainedBytes + item.bytes > acquisitionCapacity ||
            retainedCount >= 2048 ||
            now - item.created > acquisitionRetention
          )
            return true
          retainedBytes += item.bytes
          retainedCount++
          return false
        })
        const selectedAcquisitions = unknownManagement ? [] : discarded
        if (!input.dryRun && acquisitionRoot !== undefined)
          for (const item of selectedAcquisitions) {
            const trash = join(acquisitionRoot, "acquisition", "retired")
            mkdirSync(trash, { recursive: true, mode: 0o700 })
            const destination = join(trash, item.sha256 + "-" + randomUUID())
            renameSync(item.path, destination)
            retired.push(destination)
          }
        if (
          !input.dryRun &&
          selectedAcquisitions.length &&
          acquisitionDirectory !== undefined &&
          acquisitionRoot !== undefined
        ) {
          syncDirectory(acquisitionDirectory)
          syncDirectory(join(acquisitionRoot, "acquisition", "retired"))
        }
        return {
          protected_artifacts: [...protectedIds],
          candidates: selected.map((item) => item.id),
          blocked: unknownManagement ? "management_state_unknown" : null,
          dry_run: input.dryRun === true,
          acquisition: {
            candidates: selectedAcquisitions.map((item) => item.sha256),
            protected_bytes: protectedBytes,
            retained_bytes: unknownManagement
              ? acquired.reduce((total, item) => total + item.bytes, 0)
              : retainedBytes,
            max_bytes: acquisitionCapacity,
            retention_ms: acquisitionRetention,
          },
        }
      })
      const pending = [
        join(root, "retired"),
        join(root, "retired-links"),
        ...(acquisitionRoot === undefined ? [] : [join(acquisitionRoot, "acquisition", "retired")]),
      ]
      if (!input.dryRun)
        for (const directory of pending)
          if (existsSync(directory))
            for (const name of readdirSync(directory)) {
              const location = join(directory, name)
              if (!retired.includes(location)) retired.push(location)
            }
      const retained: string[] = []
      for (const path of retired) if (!(await retireToTrash(path))) retained.push(path)
      return { ...result, retired: retired.filter((path) => !retained.includes(path)), retained }
    },
  }
  return api
}
