import { expect, test } from "@effect/vitest"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { Effect } from "effect"
import { trashPath } from "../src/local-locks.ts"

const core = new URL("../src/", import.meta.url).pathname
function launch(root: string, body: string, boundary = "", preamble = "", input = false) {
  const code = `${preamble}import * as NodeServices from ${JSON.stringify(import.meta.resolve("@effect/platform-node/NodeServices"))};
import {Effect,FileSystem,Layer,ConfigProvider} from ${JSON.stringify(import.meta.resolve("effect"))};
import {Store,StoreLive,sha256} from ${JSON.stringify(core + "store.ts")};
import {SnapshotSchema} from ${JSON.stringify(core + "model.ts")};
import {loadSnapshot} from ${JSON.stringify(core + "snapshot.ts")};
import {fileRef} from ${JSON.stringify(core + "ref.ts")};
import {skillIdentity} from ${JSON.stringify(core + "shared-content.ts")};
import {artifactFileKey,artifactManifestKey} from ${JSON.stringify(core + "artifact-files.ts")};
import {selectionSnapshotIdentityInput} from ${JSON.stringify(core + "snapshot-identity.ts")};
const root=${JSON.stringify(root)};
const boundary=Layer.effect(FileSystem.FileSystem,Effect.map(FileSystem.FileSystem,fs=>({...fs,${boundary}}))).pipe(Layer.provide(NodeServices.layer));
const services=Layer.merge(NodeServices.layer,boundary);
Effect.runPromise(Effect.gen(function*(){
const store=yield* Store;
const bytes=new TextEncoder().encode('durable content');
const hash=yield* sha256(bytes);
const recordId=skillIdentity('9da21cdf-3065-52cc-adb1-6fb46cd795e6','fixture');
const snapshot={snapshot_id:'',scope:'scope',version_id:hash,entrypoint:'SKILL.md',created_at:123,
record:{id:recordId,kind:'skill',entrypoint:'SKILL.md',
locator:{type:'shared_skill',library_id:'9da21cdf-3065-52cc-adb1-6fb46cd795e6',skill_id:'fixture',
page_id:'00000000-0000-4000-8000-000000000001',
database_id:'00000000-0000-4000-8000-000000000003',
data_source_id:'00000000-0000-4000-8000-000000000004'},
name:'fixture',alias:'fixture',description:'fixture',ref:fileRef(recordId,'SKILL.md'),enabled:true,default_context:false},
files:[{path:'SKILL.md',bytes:bytes.length,sha256:hash,mode:'100644'}]};
const id='s_'+(yield* sha256(selectionSnapshotIdentityInput(snapshot)));snapshot.snapshot_id=id;
const key=artifactManifestKey(id),bodyKey=artifactFileKey(id,'SKILL.md');
${body}}).pipe(Effect.provide(StoreLive.pipe(Layer.provideMerge(services))),Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv())))).catch(e=>{console.error(String(e));process.exitCode=1});`
  const args = ["--input-type=module", "-e", code]
  const env = {
    ...process.env,
    NTN_SKILLS_HOME: root,
    NTN_SKILLS_CONFIG_HOME: root + "-config",
    NTN_SKILLS_CACHE_HOME: root + "-cache",
  }
  const worker = input
    ? spawn(process.execPath, args, { env, stdio: ["pipe", "pipe", "pipe"] })
    : spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] })
  let stdout = "",
    stderr = ""
  worker.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk
  })
  worker.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk
  })
  const done = once(worker, "close").then(([exit]) => ({ exit, stdout, stderr }))
  return { worker, done }
}
async function temporary(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "ntn-durable-"))
  try {
    await run(directory)
  } finally {
    if (process.platform === "darwin") await Effect.runPromise(trashPath(directory))
  }
}
const publish =
  "yield* store.writeBytes(bodyKey,bytes,{mode:0o444});yield* store.writeJson(key,snapshot);console.log('published')"
const consume =
  "const recovered=yield* loadSnapshot(id);console.log(JSON.stringify(recovered));console.log(new TextDecoder().decode(yield* store.readBytes(artifactFileKey(recovered.snapshot_id,recovered.files[0].path))))"

test("first nested directory parent barrier failure cannot publish a package manifest", () =>
  temporary(async (directory) => {
    const root = join(directory, "first", "nested", "state")
    const initialized = await launch(root, "console.log('initialized')").done
    expect(initialized.exit, initialized.stderr).toBe(0)
    const failed = await launch(
      root,
      publish,
      `open:(p,o)=>Effect.map(fs.open(p,o),file=>Object.create(file,{sync:{value:Effect.andThen(Effect.sync(()=>console.log('sync:'+p)),p===${JSON.stringify(directory)}?Effect.fail(new Error('parent-entry barrier failed')):file.sync)}}))`,
    ).done
    expect(failed.exit).not.toBe(0)
    expect(failed.stderr).toContain("Could not durably publish local content")
    const order = failed.stdout.trim().split("\n")
    expect(
      order.findIndex(
        (line) => line.startsWith("sync:" + root + "/packages/") && line.endsWith("/tree"),
      ),
    ).toBeLessThan(order.indexOf("sync:" + root))
    expect(order.indexOf("sync:" + root)).toBeLessThan(
      order.indexOf("sync:" + join(directory, "first", "nested")),
    )
    expect(order.indexOf("sync:" + join(directory, "first", "nested"))).toBeLessThan(
      order.indexOf("sync:" + directory),
    )
    // The injected ancestor barrier fails the object publication's directory chain after the
    // object file is installed, so the installed object must remain readable while the pointer
    // publication is never reached.
    expect(failed.stdout).not.toContain("published")
    const object = await launch(
      root,
      "console.log(new TextDecoder().decode(yield* store.readBytes(bodyKey)))",
    ).done
    expect(object.exit, object.stderr).toBe(0)
    expect(object.stdout.trim()).toBe("durable content")
    const pointers = await launch(
      root,
      "console.log(JSON.stringify(yield* store.listKeys('packages/')))",
    ).done
    expect(pointers.exit, pointers.stderr).toBe(0)
    expect(pointers.stdout.trim()).toBe("[]")
    // The failed publication must leave the canonical SQLite state opened by the initializer
    // intact: same file bytes header and a schema-valid read through a fresh connection.
    expect(
      new TextDecoder().decode((await readFile(join(root, "state.sqlite"))).subarray(0, 16)),
    ).toBe("SQLite format 3\u0000")
    const canonical = await launch(
      root,
      "console.log((yield* store.readJson('packages/s_'+ '0'.repeat(64)+'/manifest.json',SnapshotSchema))===undefined)",
    ).done
    expect(canonical.exit, canonical.stderr).toBe(0)
    expect(canonical.stdout.trim()).toBe("true")
  }))

test("reuse requires its own file and directory barriers before publishing a manifest", () =>
  temporary(async (directory) => {
    const root = join(directory, "state")
    expect(
      (await launch(root, "yield* store.writeBytes(bodyKey,bytes,{mode:0o444})").done).exit,
    ).toBe(0)
    for (const target of ["file", "directory"]) {
      const failed = await launch(
        root,
        publish,
        `open:(p,o)=>Effect.map(fs.open(p,o),file=>Object.create(file,{sync:{value:(p.includes('/tree/')&& !p.endsWith('.pending') && ${JSON.stringify(target)}==='file')||(p.endsWith('/tree')&&${JSON.stringify(target)}==='directory')?Effect.fail(new Error('reuse barrier failed')):file.sync}}))`,
      ).done
      expect(failed.exit).not.toBe(0)
      expect(failed.stderr).toContain("Could not durably publish local content")
      const pointers = await launch(
        root,
        "console.log(JSON.stringify(yield* store.listKeys('packages/')))",
      ).done
      expect(pointers.exit, pointers.stderr).toBe(0)
      expect(pointers.stdout.trim()).toBe("[]")
      const retained = await launch(
        root,
        "console.log(new TextDecoder().decode(yield* store.readBytes(bodyKey)))",
      ).done
      expect(retained.exit, retained.stderr).toBe(0)
      expect(retained.stdout.trim()).toBe("durable content")
    }
    expect((await launch(root, publish).done).exit).toBe(0)
    const consumer = await launch(root, consume).done
    expect(consumer.exit, consumer.stderr).toBe(0)
    expect(consumer.stdout).toContain("durable content")
  }))

test("two publishers reuse an installed object while its first publisher is killed before directory sync", () =>
  temporary(async (directory) => {
    const root = join(directory, "state")
    const first = launch(
      root,
      publish,
      `link:(a,b)=>Effect.andThen(fs.link(a,b),b.includes('/tree/')?Effect.andThen(Effect.sync(()=>console.log('object-installed')),Effect.never):Effect.void)`,
    )
    const [signal] = (await once(first.worker.stdout, "data")) as [Buffer]
    expect(signal.toString()).toContain("object-installed")
    try {
      const second = await launch(root, publish).done
      expect(second.exit, second.stderr).toBe(0)
    } finally {
      first.worker.kill("SIGKILL")
      await first.done
    }
    const consumer = await launch(root, consume).done
    expect(consumer.exit, consumer.stderr).toBe(0)
    expect(consumer.stdout).toContain("durable content")
  }))

test("killed manifest publisher leaves one directly readable manifest with its original timestamp", () =>
  temporary(async (directory) => {
    const root = join(directory, "state")
    const first = launch(
      root,
      publish,
      `link:(a,b)=>Effect.andThen(fs.link(a,b),b.endsWith('/manifest.json')?Effect.andThen(Effect.sync(()=>console.log('manifest-installed')),Effect.never):Effect.void)`,
    )
    const signal = await Promise.race([
      once(first.worker.stdout, "data").then(([chunk]) => String(chunk)),
      first.done.then((result) => {
        throw new Error(JSON.stringify(result))
      }),
    ])
    expect(signal).toContain("manifest-installed")
    first.worker.kill("SIGKILL")
    await first.done
    const before = await launch(
      root,
      "console.log(JSON.stringify(yield* store.listKeys('packages/')))",
    ).done
    expect(before.stdout).toContain("packages/s_")
    const consumer = await launch(root, consume).done
    expect(consumer.exit, consumer.stderr).toBe(0)
    expect(consumer.stdout).toContain('"created_at":123')
    expect(consumer.stdout).toContain("durable content")
    const after = await launch(
      root,
      "console.log(JSON.stringify(yield* store.listKeys('packages/')))",
    ).done
    expect(after.stdout).toContain("packages/s_")
  }))

test("concurrent snapshot publishers with different clocks retain one canonical timestamp", () =>
  temporary(async (directory) => {
    const root = join(directory, "state")
    const timestamps = [Date.now(), Date.now() + 60_000]
    const results = await Promise.all(
      timestamps.map(
        (createdAt) =>
          launch(
            root,
            `snapshot.created_at=${createdAt};yield* store.writeBytes(bodyKey,bytes,{mode:0o444});yield* store.writeJson(key,snapshot);const canonical=yield* loadSnapshot(id);console.log(JSON.stringify(canonical))`,
          ).done,
      ),
    )
    const published = results.map((result) => {
      expect(result.exit, result.stderr).toBe(0)
      return JSON.parse(result.stdout.trim())
    })
    expect(timestamps).toContain(published[0].created_at)
    expect(published[1]).toEqual(published[0])
    const recovered = await launch(root, "console.log(JSON.stringify(yield* loadSnapshot(id)))")
      .done
    expect(recovered.exit, recovered.stderr).toBe(0)
    expect(JSON.parse(recovered.stdout.trim())).toEqual(published[0])
  }))

test("a delayed first initializer reuses a peer's current snapshot without restaging", () =>
  temporary(async (directory) => {
    const root = join(directory, "state")
    const first = launch(
      root,
      `snapshot.created_at=111;${publish};${consume}`,
      `exists:(p)=>Effect.gen(function*(){
const present=yield* fs.exists(p);
if(p===root+'/state.sqlite'&&!present&&!pausedInitialization){
pausedInitialization=true;
yield* Effect.promise(()=>new Promise((resolve,reject)=>{
const input=createInterface({input:process.stdin});
input.once('line',command=>{command==='continue'?resolve():reject(new Error('Unexpected initialization release'));input.close()});
input.once('close',()=>reject(new Error('Initialization input closed before release')));
console.log('initial-state-absent');
}));
}
return present;
}),
link:(from,to)=>to===root+'/state.sqlite'?Effect.die(new Error('Delayed initializer must not restage the published winner')):fs.link(from,to)`,
      `import {createInterface} from 'node:readline';let pausedInitialization=false;`,
      true,
    )
    const messages = createInterface({ input: first.worker.stdout })
    try {
      const handshake = once(messages, "line", { signal: AbortSignal.timeout(15_000) })
      const ready = await Promise.race([
        handshake.then(([line]) => String(line)),
        first.done.then((result) => {
          throw new Error(JSON.stringify(result))
        }),
      ])
      expect(ready).toBe("initial-state-absent")
      const second = await launch(root, `snapshot.created_at=222;${publish};${consume}`).done
      expect(second.exit, second.stderr).toBe(0)
      const canonical = second.stdout.trim().split("\n")
      expect(canonical).toHaveLength(3)
      expect(canonical[0]).toBe("published")
      expect(canonical[1]).toContain('"created_at":222')
      expect(canonical[2]).toBe("durable content")

      const input = first.worker.stdin
      if (input === null) throw new Error("The delayed initializer requires a release input")
      input.end("continue\n")
      const resumed = await first.done
      expect(resumed.exit, resumed.stderr).toBe(0)
      expect(resumed.stdout.trim().split("\n").slice(1)).toEqual(canonical)

      const recovered = await launch(root, consume).done
      expect(recovered.exit, recovered.stderr).toBe(0)
      expect(recovered.stdout.trim().split("\n")).toEqual(canonical.slice(1))
    } finally {
      // A failed handshake or peer must not leave our delayed child waiting for input.
      if (first.worker.exitCode === null && first.worker.signalCode === null) first.worker.kill()
      await first.done
      messages.close()
    }
  }))

test("competing different immutable bytes are refused and retain the winning content", () =>
  temporary(async (directory) => {
    const root = join(directory, "state")
    const results = await Promise.all(
      ["winner-a", "winner-b"].map(
        (value) =>
          launch(
            root,
            `yield* store.writeBytes(artifactFileKey(id,'contended'),new TextEncoder().encode(${JSON.stringify(value)}))`,
          ).done,
      ),
    )
    expect(results.filter((result) => result.exit === 0)).toHaveLength(1)
    const id = (await launch(root, "console.log(id)").done).stdout.trim()
    const retained = await readFile(join(root, "packages", id, "tree", "contended"), "utf8")
    expect(["winner-a", "winner-b"]).toContain(retained)
    const refused = await launch(
      root,
      `yield* store.writeBytes(artifactFileKey(id,'contended'),new TextEncoder().encode('different'))`,
    ).done
    expect(refused.exit).not.toBe(0)
    expect(await readFile(join(root, "packages", id, "tree", "contended"), "utf8")).toBe(retained)
  }))

test("invalid manifest identity and corrupt referenced bytes never become consumable packages", () =>
  temporary(async (directory) => {
    for (const invalid of ["identity", "object"]) {
      const root = join(directory, invalid)
      const retained = await launch(
        root,
        `yield* store.writeBytes(bodyKey,bytes,{mode:0o444});yield* store.writeBytes(key,new TextEncoder().encode(JSON.stringify(${JSON.stringify(invalid)}==='identity'?{...snapshot,version_id:'different-version'}:snapshot)));${invalid === "object" ? "yield* (yield* FileSystem.FileSystem).chmod(root+'/'+bodyKey,0o644);yield* (yield* FileSystem.FileSystem).writeFile(root+'/'+bodyKey,new TextEncoder().encode('corrupt'));" : ""}`,
      ).done
      expect(retained.exit, retained.stderr).toBe(0)
      const id = (await launch(root, "console.log(id)").done).stdout.trim()
      const manifest = await readFile(join(root, "packages", id, "manifest.json"), "utf8")
      const consumer = await launch(root, consume).done
      expect(consumer.exit).not.toBe(0)
      const pointers = await launch(
        root,
        "console.log(JSON.stringify(yield* store.listKeys('packages/')))",
      ).done
      expect(pointers.stdout).toContain("packages/" + id)
      expect(await readFile(join(root, "packages", id, "manifest.json"), "utf8")).toBe(manifest)
    }
  }))
