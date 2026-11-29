import { Config, Context, Crypto, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { cacheCapacity, DEFAULT_CACHE_CAPACITY } from "./cache-retention-model.ts"
import { ConfigSchema, decode, fail, property, SkillsError, SnapshotSchema } from "./model.ts"
import { validateSnapshotAcquisition } from "./shared-acquisition-model.ts"
import type { CurrentEvidence, CurrentFact } from "./current-evidence-model.ts"
import { publicSourceResourceConfiguration } from "./shared-source-config-model.ts"
import { selectionSnapshotIdentityInput } from "./snapshot-identity.ts"
import { artifactFileKey, artifactManifestKey } from "./artifact-files.ts"
import {
  protectArtifactProduction,
  protectArtifactRead,
  protectAcquisitionProduction,
} from "./local-distribution.ts"

/** A record-bound artifact keeps its first manifest. Repeated acquisition may
 * observe different timestamps or relation display names, but cannot change
 * selected content, authority, paths or file identities. */
export function comparableSnapshotContent(input: unknown): string {
  const snapshot = decode(SnapshotSchema, input)
  const { created_at: _createdAt, ...content } = snapshot
  const acquisition = content.shared_acquisition
  if (content.record.locator.type !== "shared_skill" || acquisition?.version !== 5) {
    const { created_at: _createdAt, ...original } = property(input)
    return JSON.stringify(original)
  }
  const {
    name: _name,
    alias: _alias,
    description: _description,
    default_context: _defaultContext,
    enabled: _enabled,
    ...record
  } = content.record
  const library = acquisition.library
  const location = (table: typeof library.skills) => ({
    database_id: table.database_id,
    data_source_id: table.data_source_id,
  })
  const relations = (items: NonNullable<typeof snapshot.members>) =>
    items.map(({ id, ref }) => ({ id, ref }))
  const native = content.native_references
  return JSON.stringify({
    ...content,
    record,
    shared_acquisition: {
      ...acquisition,
      library: {
        ...library,
        skills: location(library.skills),
        files: location(library.files),
        records: location(library.records),
        ...(library.sources === undefined ? {} : { sources: location(library.sources) }),
      },
    },
    ...(content.members === undefined ? {} : { members: relations(content.members) }),
    ...(content.router_members === undefined
      ? {}
      : { router_members: relations(content.router_members) }),
    ...(content.required === undefined ? {} : { required: relations(content.required) }),
    ...(native === undefined
      ? {}
      : {
          // The resolver's current names, availability and observation hashes do
          // not alter its link destinations. Compare the actual routing facts;
          // exact delivered bytes remain bound by the file manifest above.
          native_references: {
            parent_id: native.parent_id,
            entries: native.entries.map(
              ({ name: _name, description: _description, availability: _availability, ...link }) =>
                link,
            ),
            unresolved: native.unresolved.map(({ availability: _availability, ...link }) => link),
          },
        }),
  })
}

export type StoreWriteOptions =
  | { readonly expectedCurrentWritePending: unknown }
  | { readonly expectedCurrentEvidence: CurrentEvidence }

export class Store extends Context.Service<
  Store,
  {
    readonly root: string
    readonly configRoot: string
    readonly cacheRoot: string
    readonly currentEvidence?: {
      readonly observe: (input: {
        readonly scope: string
        readonly generation: number
        readonly observed_at: number
        readonly facts: readonly CurrentFact[]
      }) => Effect.Effect<void, SkillsError>
      readonly capture: (
        scope: string,
        facts: readonly CurrentFact[],
        records?: readonly string[],
      ) => Effect.Effect<CurrentEvidence, SkillsError>
      readonly matches: (evidence: CurrentEvidence) => Effect.Effect<boolean, SkillsError>
    }
    readonly reserveCacheGeneration: (
      scope: string,
      pageId: string,
    ) => Effect.Effect<number, SkillsError>
    readonly listKeys: (prefix: string) => Effect.Effect<readonly string[], SkillsError>
    readonly retireKeys: (
      keys: readonly string[],
    ) => Effect.Effect<readonly { key: string; retention_path: string }[], SkillsError>
    readonly reclaimDerived?: (
      entries: readonly { readonly key: string; readonly sha256: string }[],
    ) => Effect.Effect<
      {
        readonly reclaimed: readonly string[]
        readonly archive: {
          readonly original_path: string
          readonly sha256: string
          readonly trash_confirmed: true
        } | null
      },
      SkillsError
    >
    readonly rebuildableCacheRecords?: () => Effect.Effect<
      readonly {
        readonly key: string
        readonly payload: string
        readonly retired: number
        readonly admitted_at: number | null
      }[],
      SkillsError
    >
    readonly readJson: <S extends Schema.ConstraintDecoder<unknown>>(
      key: string,
      schema: S,
    ) => Effect.Effect<S["Type"] | undefined, SkillsError>
    readonly writeJson: (
      key: string,
      value: unknown,
      options?: StoreWriteOptions,
    ) => Effect.Effect<void, SkillsError>
    readonly readBytes: (key: string) => Effect.Effect<Uint8Array, SkillsError>
    readonly writeBytes: (
      key: string,
      bytes: Uint8Array,
      options?: { readonly mode: number },
    ) => Effect.Effect<void, SkillsError>
    readonly backup: (
      destination: string,
    ) => Effect.Effect<{ directory: string; database: string }, SkillsError>
    readonly output: (
      destination: string,
      bytes: Uint8Array,
    ) => Effect.Effect<{ output: string; reused: boolean }, SkillsError>
  }
>()("ntn-skills/Store") {}

export const StoreLive = Layer.effect(
  Store,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const crypto = yield* Crypto.Crypto
    const settings = yield* Config.all({
      home: Config.option(Config.String("HOME")),
      userProfile: Config.option(Config.String("USERPROFILE")),
      state: Config.option(Config.String("NTN_SKILLS_HOME")),
      config: Config.option(Config.String("NTN_SKILLS_CONFIG_HOME")),
      cache: Config.option(Config.String("NTN_SKILLS_CACHE_HOME")),
      xdgState: Config.option(Config.String("XDG_STATE_HOME")),
      xdgConfig: Config.option(Config.String("XDG_CONFIG_HOME")),
      xdgCache: Config.option(Config.String("XDG_CACHE_HOME")),
    }).pipe(Effect.mapError(() => fail("CONFIG_ERROR", "Local root configuration is invalid.")))
    const home = Option.getOrUndefined(settings.home) ?? Option.getOrUndefined(settings.userProfile)
    const resolveRoot = (
      explicit: Option.Option<string>,
      xdg: Option.Option<string>,
      suffix: readonly string[],
    ) => {
      const root = Option.getOrUndefined(explicit)
      const base = Option.getOrUndefined(xdg)
      if (root !== undefined) return Effect.succeed(path.resolve(root))
      if (base !== undefined) return Effect.succeed(path.resolve(base, "ntn-skills"))
      if (home !== undefined) return Effect.succeed(path.resolve(home, ...suffix, "ntn-skills"))
      return Effect.fail(fail("CONFIG_ERROR", "Set explicit state/config/cache roots or HOME."))
    }
    const root = yield* resolveRoot(settings.state, settings.xdgState, [".local", "state"])
    const configRoot = yield* resolveRoot(settings.config, settings.xdgConfig, [".config"])
    const cacheRoot = yield* resolveRoot(settings.cache, settings.xdgCache, [".cache"])
    let capacity = DEFAULT_CACHE_CAPACITY
    if (yield* fs.exists(path.join(configRoot, "config.json"))) {
      const rawConfig = yield* fs.readFileString(path.join(configRoot, "config.json"))
      capacity = yield* Effect.try({
        try: () => cacheCapacity(property(JSON.parse(rawConfig)).cache_capacity),
        catch: (error) =>
          error instanceof SkillsError
            ? error
            : fail("STATE_CORRUPT", "Cache capacity configuration is invalid."),
      })
      const oldBindings = yield* Effect.try({
        try: () => {
          const value = property(JSON.parse(rawConfig))
          return value.sync_bindings ?? value.upstream_database
        },
        catch: () => fail("STATE_CORRUPT", "Configuration JSON is corrupt."),
      })
      if (oldBindings !== undefined)
        return yield* Effect.fail(
          fail(
            "STATE_CUTOVER_REQUIRED",
            "The configuration contains retired bindings. Use explicit new current roots; retain old roots for read-only extraction.",
          ),
        )
    }
    const { sqliteState } = yield* Effect.promise(() => import("./sqlite-state.ts"))
    const state = yield* sqliteState(root, fs, capacity)
    const location = (key: string) =>
      key === "config.json"
        ? path.join(configRoot, key)
        : key.startsWith("acquisition/")
          ? path.join(cacheRoot, key)
          : path.join(root, key)
    // Sync every ancestor, including existing directories: another publisher may have
    // created one without reaching its own parent-entry durability barrier yet.
    const syncDirectoryChain = (directory: string) =>
      Effect.gen(function* () {
        let current = directory
        while (true) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* fs.open(current, { flag: "r" })
              yield* handle.sync
            }),
          )
          const parent = path.dirname(current)
          if (parent === current) break
          current = parent
        }
      })
    const durableExisting = (key: string, bytes: Uint8Array) =>
      Effect.scoped(
        Effect.gen(function* () {
          const destination = location(key)
          const existing = yield* fs.readFile(destination)
          let equivalentSnapshot = false
          if (/^packages\/s_[a-f0-9]{64}\/manifest\.json$/u.test(key)) {
            const pair = yield* Effect.try({
              try: () => {
                const actual = JSON.parse(new TextDecoder().decode(existing)) as unknown
                const proposed = JSON.parse(new TextDecoder().decode(bytes)) as unknown
                return [
                  comparableSnapshotContent(actual),
                  comparableSnapshotContent(proposed),
                ] as const
              },
              catch: () => fail("STATE_CORRUPT", "Snapshot manifest is invalid.", { key }),
            })
            equivalentSnapshot = pair[0] === pair[1]
          }
          if (
            !equivalentSnapshot &&
            (existing.length !== bytes.length ||
              existing.some((byte, index) => byte !== bytes[index]))
          )
            return yield* Effect.fail(
              fail("STATE_CORRUPT", "An immutable local content identity cannot be overwritten.", {
                key,
              }),
            )
          const file = yield* fs.open(destination, { flag: "r", noFollow: true })
          yield* file.sync
          yield* syncDirectoryChain(path.dirname(destination))
        }),
      )
    const writeBytes = (key: string, bytes: Uint8Array, options?: { readonly mode: number }) =>
      Effect.scoped(
        Effect.gen(function* () {
          if (key.startsWith("objects/") || key.startsWith("snapshots/"))
            return yield* Effect.fail(
              fail("STATE_CUTOVER_REQUIRED", "Retired consumer storage is not writable."),
            )
          const artifact = /^packages\/(s_[a-f0-9]{64})\//u.exec(key)?.[1]
          if (artifact !== undefined)
            yield* Effect.try({
              try: () => protectArtifactProduction(root, artifact),
              catch: (error) =>
                error instanceof SkillsError
                  ? error
                  : fail("STORAGE_ERROR", "Could not protect an artifact preparation."),
            })
          const acquisition = /^acquisition\/blobs\/([a-f0-9]{64})$/u.exec(key)?.[1]
          if (acquisition !== undefined)
            yield* Effect.try({
              try: () => protectAcquisitionProduction(root, cacheRoot, acquisition),
              catch: (error) =>
                error instanceof SkillsError
                  ? error
                  : fail("STORAGE_ERROR", "Could not protect acquisition bytes."),
            })
          const destination = location(key)
          if (key !== "config.json" && (yield* fs.exists(destination)))
            return yield* durableExisting(key, bytes)
          yield* fs.makeDirectory(path.dirname(destination), { recursive: true, mode: 0o700 })
          const staged = `${destination}.${process.pid}.${yield* crypto.randomUUIDv4()}.pending`
          const file = yield* fs.open(staged, {
            flag: "wx",
            mode: options?.mode ?? 0o600,
            noFollow: true,
          })
          yield* Effect.addFinalizer(() => fs.remove(staged, { force: true }).pipe(Effect.orDie))
          yield* file.writeAll(bytes)
          yield* file.sync
          if (key === "config.json") {
            yield* fs.rename(staged, destination)
            yield* syncDirectoryChain(path.dirname(destination))
          } else {
            // link is an atomic no-replace install. rename can overwrite a competing
            // immutable publisher before its different bytes have been rejected.
            yield* fs.link(staged, destination).pipe(
              Effect.catchIf(
                (error) => error.reason._tag === "AlreadyExists",
                () => Effect.void,
              ),
            )
            yield* durableExisting(key, bytes)
          }
        }),
      ).pipe(
        Effect.mapError((error) =>
          error instanceof SkillsError
            ? error
            : fail("STORAGE_ERROR", "Could not durably publish local content.", { key }),
        ),
      )
    const readBytes = (key: string) =>
      Effect.gen(function* () {
        const artifact = /^packages\/(s_[a-f0-9]{64})\//u.exec(key)?.[1]
        if (artifact !== undefined)
          yield* Effect.try({
            try: () => protectArtifactRead(root, artifact),
            catch: (error) =>
              error instanceof SkillsError
                ? error
                : fail("STORAGE_ERROR", "Could not protect an artifact read."),
          })
        const acquisition = /^acquisition\/blobs\/([a-f0-9]{64})$/u.exec(key)?.[1]
        if (acquisition !== undefined)
          yield* Effect.try({
            try: () => protectAcquisitionProduction(root, cacheRoot, acquisition, true),
            catch: (error) =>
              error instanceof SkillsError
                ? error
                : fail("STORAGE_ERROR", "Could not protect acquisition bytes."),
          })
        if (key.startsWith("objects/") || key.startsWith("snapshots/"))
          return yield* Effect.fail(
            fail("STATE_CUTOVER_REQUIRED", "Retired consumer storage is not readable."),
          )
        return yield* fs.readFile(location(key)).pipe(
          Effect.mapError(() =>
            fail("SNAPSHOT_MISSING", "The requested content file is unavailable locally.", {
              key,
            }),
          ),
        )
      })
    const validateObjects = (snapshot: typeof SnapshotSchema.Type) =>
      Effect.gen(function* () {
        const identities = yield* Effect.forEach(
          [selectionSnapshotIdentityInput(snapshot)],
          (input) =>
            crypto
              .digest("SHA-256", new TextEncoder().encode(input))
              .pipe(
                Effect.map(
                  (hash) =>
                    `s_${Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("")}`,
                ),
              ),
        )
        if (!identities.includes(snapshot.snapshot_id))
          return yield* Effect.fail(
            fail("STATE_CORRUPT", "Snapshot identity does not bind its retained selection."),
          )
        const deferred = yield* Effect.try({
          try: () => validateSnapshotAcquisition(snapshot),
          catch: (error) =>
            error instanceof SkillsError
              ? error
              : fail("STATE_CORRUPT", "Invalid frozen snapshot acquisition."),
        })
        for (const file of snapshot.files) {
          if (!/^[a-f0-9]{64}$/.test(file.sha256))
            return yield* Effect.fail(fail("STATE_CORRUPT", "Snapshot object identity is invalid."))
          // A frozen raw acquisition is a complete manifest fact, not a claim
          // that its bytes are local. Selected/full readers verify actual bytes.
          if (deferred.has(file.path)) continue
          const bytes = yield* readBytes(artifactFileKey(snapshot.snapshot_id, file.path))
          const hash = yield* crypto.digest("SHA-256", bytes)
          if (
            bytes.length !== file.bytes ||
            Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !== file.sha256
          )
            return yield* Effect.fail(
              fail("STATE_CORRUPT", "Snapshot references a missing or corrupt durable object.", {
                path: file.path,
              }),
            )
          yield* durableExisting(artifactFileKey(snapshot.snapshot_id, file.path), bytes)
        }
      })
    return {
      root,
      configRoot,
      cacheRoot,
      reserveCacheGeneration: state.reserve,
      currentEvidence: state.currentEvidence,
      listKeys: (prefix: string) =>
        Effect.gen(function* () {
          if (prefix !== "packages" && prefix !== "packages/")
            return (yield* state.list(prefix)).filter((key) => !key.startsWith("snapshots/"))
          const packages = path.join(root, "packages")
          if (!(yield* fs.exists(packages))) return []
          const result: string[] = []
          for (const id of yield* fs.readDirectory(packages)) {
            if (!/^s_[a-f0-9]{64}$/u.test(id)) continue
            const key = artifactManifestKey(id)
            if (yield* fs.exists(location(key))) result.push(key)
          }
          return result.sort()
        }).pipe(
          Effect.mapError((error) =>
            error instanceof SkillsError
              ? error
              : fail("STORAGE_ERROR", "Could not list installed artifacts."),
          ),
        ),
      retireKeys: state.retire,
      reclaimDerived: state.reclaimDerived,
      rebuildableCacheRecords: state.rebuildableCacheRecords,
      backup: state.backup,
      writeBytes,
      readBytes,
      writeJson: (key: string, value: unknown, options?: StoreWriteOptions) =>
        Effect.gen(function* () {
          if (key.startsWith("objects/") || key.startsWith("snapshots/"))
            return yield* Effect.fail(
              fail("STATE_CUTOVER_REQUIRED", "Retired consumer storage is not writable."),
            )
          if (
            options !== undefined &&
            "expectedCurrentWritePending" in options &&
            !/^operations\/current-write-pending\/[a-f0-9]{64}\/pending\.json$/u.test(key)
          )
            return yield* Effect.fail(
              fail(
                "INVALID_ARGUMENT",
                "Expected-current replacement only addresses a current write pending key.",
                { key },
              ),
            )
          if (key === "config.json") {
            const config = property(value)
            if (config.sync_bindings !== undefined || config.upstream_database !== undefined)
              return yield* Effect.fail(
                fail(
                  "STATE_CUTOVER_REQUIRED",
                  "Retired binding and subscription configuration is not accepted by current state.",
                ),
              )
            return yield* writeBytes(key, new TextEncoder().encode(JSON.stringify(config)))
          }
          if (/^packages\/s_[a-f0-9]{64}\/manifest\.json$/u.test(key)) {
            const snapshot = yield* Effect.try({
              try: () => decode(SnapshotSchema, value),
              catch: () => fail("STATE_CORRUPT", "Snapshot manifest is invalid."),
            })
            if (key !== artifactManifestKey(snapshot.snapshot_id))
              return yield* Effect.fail(
                fail("STATE_CORRUPT", "Snapshot storage key differs from its identity."),
              )
            yield* validateObjects(snapshot)
            // Declared raw acquisition paths can remain absent until selected;
            // the manifest and every already installed file are immutable.
            yield* writeBytes(key, new TextEncoder().encode(JSON.stringify(value)))
            const bytes = yield* readBytes(key)
            const canonical = yield* Effect.try({
              try: () => decode(SnapshotSchema, JSON.parse(new TextDecoder().decode(bytes))),
              catch: () => fail("STATE_CORRUPT", "Invalid canonical snapshot."),
            })
            if (
              canonical.snapshot_id !== snapshot.snapshot_id ||
              canonical.scope !== snapshot.scope ||
              canonical.record.id !== snapshot.record.id ||
              canonical.version_id !== snapshot.version_id
            )
              return yield* Effect.fail(
                fail("STATE_CORRUPT", "Canonical snapshot identity differs from its publication."),
              )
            yield* validateObjects(canonical)
            return
          }
          yield* state.write(key, value, options)
        }).pipe(
          Effect.mapError((e) =>
            e instanceof SkillsError
              ? e
              : fail("STORAGE_ERROR", "Could not publish domain state.", { key }),
          ),
        ),
      readJson: <S extends Schema.ConstraintDecoder<unknown>>(key: string, schema: S) =>
        Effect.gen(function* () {
          let value: unknown
          if (key === "config.json") {
            let config: Record<string, unknown> = {}
            if (yield* fs.exists(location(key))) {
              const raw = yield* fs.readFileString(location(key))
              config = yield* Effect.try({
                try: () => property(JSON.parse(raw)),
                catch: () => fail("STATE_CORRUPT", "Configuration JSON is corrupt."),
              })
              if (config.sync_bindings !== undefined || config.upstream_database !== undefined)
                return yield* Effect.fail(
                  fail(
                    "STATE_CUTOVER_REQUIRED",
                    "The configuration contains retired bindings. Use explicit new current roots; retain old roots for read-only extraction.",
                  ),
                )
            }
            value = config
          } else if (/^packages\/s_[a-f0-9]{64}\/manifest\.json$/u.test(key)) {
            yield* Effect.try({
              try: () => protectArtifactRead(root, key.split("/")[1]!),
              catch: (error) =>
                error instanceof SkillsError
                  ? error
                  : fail("STORAGE_ERROR", "Could not protect an artifact read."),
            })
            if (!(yield* fs.exists(location(key)))) return undefined
            const raw = yield* fs.readFileString(location(key))
            value = yield* Effect.try({
              try: () => JSON.parse(raw),
              catch: () => fail("STATE_CORRUPT", "Artifact manifest is corrupt.", { key }),
            })
          } else {
            if (key.startsWith("snapshots/") || key.startsWith("objects/"))
              return yield* Effect.fail(
                fail(
                  "STATE_CUTOVER_REQUIRED",
                  "Retired consumer storage is not readable. Select current content again.",
                ),
              )
            value = yield* state.read(key)
          }
          if (value === undefined) return undefined
          return yield* Effect.try({
            try: () => {
              const decoded = decode(schema, value)
              return key === "config.json"
                ? ({ ...property(value), ...property(decoded) } as S["Type"])
                : decoded
            },
            catch: () =>
              fail("STATE_CORRUPT", "Local domain state failed schema validation.", { key }),
          })
        }).pipe(
          Effect.mapError((e) =>
            e instanceof SkillsError
              ? e
              : fail("STORAGE_ERROR", "Could not read local state.", { key }),
          ),
        ),
      output: (destination: string, bytes: Uint8Array) =>
        Effect.gen(function* () {
          const full = path.resolve(destination)
          if (yield* fs.exists(full)) {
            const info = yield* fs.stat(full)
            const existing = info.type === "File" ? yield* fs.readFile(full) : undefined
            if (
              !existing ||
              existing.length !== bytes.length ||
              existing.some((byte, index) => byte !== bytes[index])
            )
              return yield* Effect.fail(
                fail("OUTPUT_CONFLICT", "Existing output differs or is not a file.", {
                  output: full,
                }),
              )
            return { output: full, reused: true }
          }
          yield* fs.writeFile(full, bytes, { flag: "wx", mode: 0o600 })
          return { output: full, reused: false }
        }).pipe(
          Effect.mapError((error) =>
            error instanceof SkillsError
              ? error
              : fail("OUTPUT_FAILED", "Could not write output; parent directory must exist.", {
                  destination,
                }),
          ),
        ),
    }
  }),
)

export const configuration = Effect.gen(function* () {
  return (yield* (yield* Store).readJson("config.json", ConfigSchema)) ?? { sources: [] }
})
export const configuredSources = configuration.pipe(Effect.map((config) => config.sources ?? []))
export const configuredToken = Effect.gen(function* () {
  const config = yield* configuration
  if (config.token?.trim()) return config.token.trim()
  const token = yield* Config.option(Config.String("NOTION_API_TOKEN")).pipe(
    Effect.mapError(() => fail("CONFIG_ERROR", "The credential configuration is invalid.")),
  )
  return Option.getOrUndefined(token)?.trim() || undefined
})
export function publicConfiguration(config: typeof ConfigSchema.Type) {
  const { token, source_resources, ...visible } = config
  return {
    ...visible,
    ...(source_resources === undefined
      ? {}
      : { source_resources: publicSourceResourceConfiguration(source_resources) }),
    token_configured: Boolean(token?.trim()),
  }
}
export function setToken(input?: string) {
  return Effect.gen(function* () {
    const token = input?.trim()
    if (input !== undefined && (!token || /\s/.test(token)))
      return yield* Effect.fail(
        fail("INVALID_ARGUMENT", "Provide one non-empty token through standard input."),
      )
    const { token: _previous, ...config } = yield* configuration
    const next = { ...config, ...(token ? { token } : {}) }
    yield* (yield* Store).writeJson("config.json", next)
    return publicConfiguration(next)
  })
}
export const sha256 = (input: string | Uint8Array) =>
  Effect.gen(function* () {
    const hash = yield* (yield* Crypto.Crypto).digest(
      "SHA-256",
      typeof input === "string" ? new TextEncoder().encode(input) : input,
    )
    return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("")
  }).pipe(Effect.mapError(() => fail("CRYPTO_ERROR", "Could not compute a content identity.")))
