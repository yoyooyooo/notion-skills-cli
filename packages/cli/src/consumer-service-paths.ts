import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { resolve, join } from "node:path"
import { property } from "../../core/src/model.ts"

export type ServiceEnvironment = Readonly<Record<string, string | undefined>>

/** Resolve only the caller's explicit local roots; never borrow a Pi cwd. */
export function consumerServicePaths(env: ServiceEnvironment = process.env, cwd = process.cwd()) {
  const home = env.HOME ?? env.USERPROFILE ?? homedir()
  const root = resolve(
    cwd,
    env.NTN_SKILLS_HOME ??
      (env.XDG_STATE_HOME
        ? join(env.XDG_STATE_HOME, "ntn-skills")
        : join(home, ".local/state/ntn-skills")),
  )
  const configRoot = resolve(
    cwd,
    env.NTN_SKILLS_CONFIG_HOME ??
      (env.XDG_CONFIG_HOME
        ? join(env.XDG_CONFIG_HOME, "ntn-skills")
        : join(home, ".config/ntn-skills")),
  )
  const cacheRoot = resolve(
    cwd,
    env.NTN_SKILLS_CACHE_HOME ??
      (env.XDG_CACHE_HOME
        ? join(env.XDG_CACHE_HOME, "ntn-skills")
        : join(home, ".cache/ntn-skills")),
  )
  const identity = createHash("sha256")
    .update(JSON.stringify([root, configRoot, cacheRoot]))
    .digest("hex")
    .slice(0, 24)
  // AF_UNIX paths are limited to 104 bytes on macOS. Roots themselves can be long.
  const socket = join("/tmp", `ntn-skills-${process.getuid?.() ?? "user"}-${identity}.sock`)
  return {
    root,
    configRoot,
    cacheRoot,
    socket,
    serviceRoot: join(root, "service"),
    configuration: join(configRoot, "consumer-service.json"),
    identity,
  }
}

export async function serviceCredentialFingerprint(
  env: ServiceEnvironment,
  cwd?: string,
): Promise<string | null> {
  let token = env.NOTION_API_TOKEN
  try {
    const config = property(
      JSON.parse(
        await readFile(join(consumerServicePaths(env, cwd).configRoot, "config.json"), "utf8"),
      ),
    )
    if (typeof config.token === "string" && config.token) token = config.token
  } catch (error) {
    if (property(error).code !== "ENOENT") throw error
  }
  if (!token) return null
  return createHash("sha256")
    .update(JSON.stringify([token, env.NOTION_API_BASE_URL ?? "https://api.notion.com"]))
    .digest("hex")
}
