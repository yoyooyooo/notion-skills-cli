import { execFile } from "node:child_process"
import { readFile, mkdir, writeFile, chmod, realpath } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { homedir } from "node:os"
import { fail, property, SkillsError } from "../../core/src/model.ts"
import { consumerServicePaths, type ServiceEnvironment } from "./consumer-service-paths.ts"
import { consumerServiceRequest } from "./consumer-service-client.ts"
import { readConsumerServiceConfiguration } from "./consumer-service.ts"

function execute(
  file: string,
  args: string[],
  options: typeof executeOptions,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((accept, reject) => {
    const child = execFile(file, args, options, (error, stdout, stderr) => {
      if (error) reject(error)
      else accept({ stdout, stderr })
    })
    child.stdin?.end()
  })
}
const executeOptions = { timeout: 30000, maxBuffer: 1024 * 1024, encoding: "utf8" as const }
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
function serviceEnvironment(env: ServiceEnvironment) {
  const paths = consumerServicePaths(env)
  const selected: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) if (value !== undefined) selected[key] = value
  return {
    ...selected,
    NTN_SKILLS_HOME: paths.root,
    NTN_SKILLS_CONFIG_HOME: paths.configRoot,
    NTN_SKILLS_CACHE_HOME: paths.cacheRoot,
    NTN_SKILLS_SCHEDULER_ROOT: env.NTN_SKILLS_SCHEDULER_ROOT ?? join(paths.root, "request-engine"),
  }
}
async function awaitService(env: ServiceEnvironment, timeout = 10000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      return await consumerServiceRequest(
        "status",
        {},
        { env, deadline: Math.min(deadline, Date.now() + 1000) },
      )
    } catch (error) {
      if (!(error instanceof SkillsError) || error.code !== "SERVICE_UNAVAILABLE") throw error
    }
    await pause(50)
  }
  throw fail("SERVICE_START_FAILED", "The supervised consumption service did not become ready.")
}
export async function startConsumerService(env: ServiceEnvironment = process.env) {
  return installConsumerService(env)
}
async function requestStop(env: ServiceEnvironment) {
  try {
    return await consumerServiceRequest("stop", {}, { env })
  } catch (error) {
    if (error instanceof SkillsError && error.code === "SERVICE_UNAVAILABLE")
      return { stopped: true, already_stopped: true }
    throw error
  }
}
export async function stopConsumerService(env: ServiceEnvironment = process.env) {
  const label = "ntn-skills-consumer-" + consumerServicePaths(env).identity
  if (process.platform === "darwin") {
    const target = "gui/" + process.getuid!() + "/" + label
    let loaded = false
    try {
      await execute("/bin/launchctl", ["print", target], executeOptions)
      loaded = true
    } catch {}
    if (loaded) await execute("/bin/launchctl", ["bootout", target], executeOptions)
  } else if (process.platform === "linux") {
    let loaded = false
    try {
      await execute(
        "systemctl",
        ["--user", "is-active", "--quiet", label + ".service"],
        executeOptions,
      )
      loaded = true
    } catch {}
    if (loaded) await execute("systemctl", ["--user", "stop", label + ".service"], executeOptions)
  }
  return requestStop(env)
}
export async function consumerServiceResults(env: ServiceEnvironment = process.env) {
  try {
    return await consumerServiceRequest("results", {}, { env })
  } catch (error) {
    if (!(error instanceof SkillsError) || error.code !== "SERVICE_UNAVAILABLE") throw error
    const stored = property(
      JSON.parse(
        await readFile(join(consumerServicePaths(env).serviceRoot, "status.json"), "utf8"),
      ),
    )
    return {
      running: false,
      run_id: stored.run_id,
      updated_at: stored.updated_at,
      totals: stored.totals,
      results: stored.results,
    }
  }
}
const xml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
const systemd = (value: string) =>
  '"' +
  value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("%", "%%")
    .replaceAll("\n", "\\n") +
  '"'
export async function installConsumerService(env: ServiceEnvironment = process.env) {
  await readConsumerServiceConfiguration(env)
  const entrypoint = await realpath(resolve(process.argv[1] ?? ""))
  if (
    entrypoint.includes("/notion-skills-environments/") ||
    entrypoint.includes("/.devspace/worktrees/")
  )
    throw fail(
      "SERVICE_INSTALL_UNSTABLE_PATH",
      "Install supervision from the retained daily package, after the paired build is deployed.",
    )
  const paths = consumerServicePaths(env),
    home = env.HOME ?? env.USERPROFILE ?? homedir()
  const label = "ntn-skills-consumer-" + paths.identity
  const inherited = serviceEnvironment(env)
  const keep = new Set([
    "HOME",
    "USERPROFILE",
    "PATH",
    "LANG",
    "LC_ALL",
    "GH_CONFIG_DIR",
    "SSH_AUTH_SOCK",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "NOTION_API_TOKEN",
    "NOTION_API_BASE_URL",
    "NOTION_MCP_TOKEN",
    "NOTION_MCP_URL",
    "NTN_SKILLS_HOME",
    "NTN_SKILLS_CONFIG_HOME",
    "NTN_SKILLS_CACHE_HOME",
    "NTN_SKILLS_SCHEDULER_ROOT",
  ])
  const selected = Object.entries(inherited).filter(([key]) => keep.has(key))
  let filename: string, content: string, kind: string
  if (process.platform === "darwin") {
    kind = "launchd"
    filename = join(home, "Library/LaunchAgents", label + ".plist")
    content =
      '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>' +
      "<key>Label</key><string>" +
      xml(label) +
      "</string><key>ProgramArguments</key><array>" +
      [process.execPath, entrypoint, "service", "run"]
        .map((arg) => "<string>" + xml(arg) + "</string>")
        .join("") +
      "</array><key>EnvironmentVariables</key><dict>" +
      selected
        .map(([key, value]) => "<key>" + xml(key) + "</key><string>" + xml(value) + "</string>")
        .join("") +
      "</dict><key>WorkingDirectory</key><string>" +
      xml(home) +
      "</string><key>RunAtLoad</key><true/><key>KeepAlive</key><true/>" +
      "<key>ThrottleInterval</key><integer>10</integer><key>StandardOutPath</key><string>/dev/null</string><key>StandardErrorPath</key><string>/dev/null</string></dict></plist>\n"
  } else if (process.platform === "linux") {
    kind = "systemd"
    filename = join(
      env.XDG_CONFIG_HOME ?? join(home, ".config"),
      "systemd/user",
      label + ".service",
    )
    content =
      "[Unit]\nDescription=Notion Skills user consumption service\nAfter=network.target\n\n[Service]\nType=simple\n" +
      "ExecStart=" +
      [process.execPath, entrypoint, "service", "run"].map(systemd).join(" ") +
      "\n" +
      "WorkingDirectory=" +
      systemd(home) +
      "\n" +
      selected.map(([key, value]) => "Environment=" + systemd(key + "=" + value)).join("\n") +
      "\nRestart=always\nRestartSec=10\nTimeoutStopSec=30\nStandardOutput=null\nStandardError=null\n\n[Install]\nWantedBy=default.target\n"
  } else
    throw fail(
      "SERVICE_SUPERVISOR_UNSUPPORTED",
      "This host requires a supported user service supervisor.",
    )
  const before = await readFile(filename, "utf8").catch((error) => {
    if (property(error).code === "ENOENT") return undefined
    throw error
  })
  const changed = before !== content
  await mkdir(dirname(filename), { recursive: true, mode: 0o700 })
  if (changed) {
    await writeFile(filename, content, { mode: 0o600 })
    await chmod(filename, 0o600)
  }
  if (kind === "launchd") {
    const domain = "gui/" + process.getuid!()
    let loaded = false
    try {
      await execute("/bin/launchctl", ["print", domain + "/" + label], executeOptions)
      loaded = true
    } catch {}
    if (changed && loaded) {
      await execute("/bin/launchctl", ["bootout", domain + "/" + label], executeOptions)
      loaded = false
    }
    if (!loaded) {
      await requestStop(env)
      await execute("/bin/launchctl", ["bootstrap", domain, filename], executeOptions)
    }
  } else {
    let active = false
    try {
      await execute(
        "systemctl",
        ["--user", "is-active", "--quiet", label + ".service"],
        executeOptions,
      )
      active = true
    } catch {}
    if (changed) await execute("systemctl", ["--user", "daemon-reload"], executeOptions)
    if (!active) await requestStop(env)
    await execute("systemctl", ["--user", "enable", "--now", label + ".service"], executeOptions)
    if (changed && active)
      await execute("systemctl", ["--user", "restart", label + ".service"], executeOptions)
  }
  return {
    installed: true,
    supervisor: kind,
    changed,
    definition: filename,
    status: await awaitService(env, 30000),
  }
}
