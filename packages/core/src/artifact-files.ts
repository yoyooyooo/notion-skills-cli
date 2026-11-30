import { Effect } from "effect"
import { createHash } from "node:crypto"
import { isAbsolute, resolve } from "node:path"
import { fail, type Snapshot } from "./model.ts"
import { normalizePath } from "./ref.ts"
import { Store } from "./store.ts"

export type LocalArtifact = {
  readonly artifact_id: string
  readonly directory: string
  readonly entry_path: string
}

export function artifactManifestKey(id: string): string {
  if (!/^s_[a-f0-9]{64}$/u.test(id)) throw fail("INVALID_SNAPSHOT", "Invalid artifact identity.")
  return `packages/${id}/manifest.json`
}

export function artifactFileKey(id: string, path: string): string {
  artifactManifestKey(id)
  if (!path || normalizePath(path) !== path || isAbsolute(path) || path.includes("\\"))
    throw fail("INVALID_PATH", "An artifact file needs a canonical relative path.")
  return `packages/${id}/tree/${path}`
}

export function artifactLocal(
  root: string,
  snapshot: Pick<Snapshot, "snapshot_id" | "entrypoint">,
): LocalArtifact {
  const file = artifactFileKey(snapshot.snapshot_id, snapshot.entrypoint)
  return {
    artifact_id: snapshot.snapshot_id,
    directory: resolve(root, "packages", snapshot.snapshot_id, "tree"),
    entry_path: resolve(root, file),
  }
}

/** Raw Git/native acquisition cache, never a fixed consumer reader. */
export function acquisitionObjectKey(hash: string): string {
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw fail("STATE_CORRUPT", "Invalid acquisition hash.")
  return `acquisition/blobs/${hash}`
}

export function writeArtifactFiles(snapshot: Snapshot, files: ReadonlyMap<string, Uint8Array>) {
  return Effect.gen(function* () {
    const store = yield* Store
    for (const [path, bytes] of files) {
      const entry = snapshot.files.find((file) => file.path === path)
      if (entry === undefined)
        return yield* Effect.fail(fail("FILE_NOT_FOUND", "Undeclared artifact file.", { path }))
      if (
        bytes.length !== entry.bytes ||
        createHash("sha256").update(bytes).digest("hex") !== entry.sha256
      )
        return yield* Effect.fail(
          fail("STATE_CORRUPT", "Prepared bytes differ from their artifact manifest.", { path }),
        )
      yield* store.writeBytes(artifactFileKey(snapshot.snapshot_id, path), bytes, {
        mode: entry.mode === "100755" ? 0o555 : 0o444,
      })
    }
    yield* store.writeJson(artifactManifestKey(snapshot.snapshot_id), snapshot)
  })
}
