import { request } from "node:http"
import { randomUUID } from "node:crypto"
import { fail, property } from "../../core/src/model.ts"
import type { McpAuthorizationRequest } from "../../core/src/notion-mcp-auth.ts"
import type { OperationOptions } from "./operation-runtime.ts"
import { consumerServicePaths, serviceCredentialFingerprint } from "./consumer-service-paths.ts"

export const CONSUMER_SERVICE_VERSION = 2
export type ConsumerServiceMethod =
  | "status"
  | "sync"
  | "stop"
  | "results"
  | "consume"
  | "readSkill"
  | "readResources"
  | "listSkill"
  | "listCatalog"
  | "listSkills"
  | "resolveReference"
  | "resolveLibrary"
  | "discoverSourceMembers"
  | "contentSearch"
  | "bindEntryTarget"
  | "listViews"
  | "exportSkill"
  | "prepareGraph"
  | "resolveSkillRef"
  | "consumeTarget"

export interface ServiceCallOptions extends OperationOptions {
  readonly deadline?: number
  readonly onAuthorize?: (request: McpAuthorizationRequest) => Promise<void>
}

export type ConsumerServiceMessage =
  | {
      readonly type: "authorization-open"
      readonly presentation_id: string
      readonly url: string
      readonly deadline: number
    }
  | { readonly type: "authorization-close"; readonly presentation_id: string }
  | { readonly type: "result"; readonly result: unknown }
  | {
      readonly type: "error"
      readonly error: {
        readonly code: string
        readonly message: string
        readonly details?: unknown
      }
    }

export function consumerServiceWaitBudget(method: string): number {
  return method === "status" ? 3000 : method === "contentSearch" ? 360000 : 840000
}

/** The service owns remote work. A disconnected content-search request retires
 * its own foreground authorization owner, never another search or producer. */
export async function consumerServiceRequest(
  method: ConsumerServiceMethod,
  input: unknown,
  options: ServiceCallOptions = {},
): Promise<unknown> {
  const paths = consumerServicePaths(options.env ?? process.env, options.cwd)
  const id = randomUUID()
  if (options.deadline !== undefined && !Number.isSafeInteger(options.deadline))
    throw fail("INVALID_ARGUMENT", "The local service deadline must be a finite safe integer.")
  if (
    options.onAuthorize !== undefined &&
    (method !== "contentSearch" || typeof options.onAuthorize !== "function")
  )
    throw fail("INVALID_ARGUMENT", "Only content search can present authorization.")
  const deadline = Math.min(
    options.deadline ?? Infinity,
    Date.now() + consumerServiceWaitBudget(method),
  )
  if (options.signal?.aborted)
    return Promise.reject(fail("CANCELLED", "The local service wait was cancelled."))
  const payload = JSON.stringify({
    version: CONSUMER_SERVICE_VERSION,
    id,
    method,
    input,
    roots: paths.identity,
    deadline,
    can_authorize: options.onAuthorize !== undefined,
    credential: await serviceCredentialFingerprint(options.env ?? process.env, options.cwd),
  })
  if (options.signal?.aborted)
    throw fail("CANCELLED", "The local service wait was cancelled before submission.")
  if (Date.now() >= deadline)
    throw fail(
      "SERVICE_WAIT_TIMEOUT",
      "The local service wait reached its deadline before submission.",
    )
  return new Promise((resolveResult, reject) => {
    let completed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let presentation: { id: string; controller: AbortController } | undefined
    let terminal: { value?: unknown; error?: unknown } | undefined
    const presentations = new Set<string>()
    const closePresentation = () => {
      const previous = presentation
      presentation = undefined
      previous?.controller.abort()
    }
    const finish = (error: unknown, value?: unknown) => {
      if (completed) return
      completed = true
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", abort)
      closePresentation()
      if (error) req.destroy()
      if (error) reject(error)
      else resolveResult(value)
    }
    const protocolError = () =>
      fail(
        "SERVICE_PROTOCOL_MISMATCH",
        "The local service response does not match this request or its NDJSON protocol. Restart the paired service.",
      )
    const frame = (line: string) => {
      if (terminal !== undefined) throw protocolError()
      const value: unknown = JSON.parse(line)
      const envelope = property(value)
      if (
        envelope.version !== CONSUMER_SERVICE_VERSION ||
        envelope.id !== id ||
        envelope.method !== method ||
        envelope.roots !== paths.identity
      )
        throw protocolError()
      const fields: Record<string, readonly string[]> = {
        "authorization-open": ["presentation_id", "url", "deadline"],
        "authorization-close": ["presentation_id"],
        result: ["result"],
        error: ["error"],
      }
      const allowed = typeof envelope.type === "string" ? fields[envelope.type] : undefined
      if (
        !allowed ||
        Object.keys(envelope).some(
          (key) => !["version", "id", "method", "roots", "type", ...allowed].includes(key),
        )
      )
        throw protocolError()
      switch (envelope.type) {
        case "authorization-open": {
          if (
            method !== "contentSearch" ||
            !options.onAuthorize ||
            presentation ||
            typeof envelope.presentation_id !== "string" ||
            !envelope.presentation_id ||
            envelope.presentation_id.length > 128 ||
            presentations.has(envelope.presentation_id) ||
            typeof envelope.url !== "string" ||
            envelope.url.length > 16384 ||
            !Number.isSafeInteger(envelope.deadline) ||
            Number(envelope.deadline) > deadline ||
            Number(envelope.deadline) <= 0
          )
            throw protocolError()
          let url: URL
          try {
            url = new URL(envelope.url)
          } catch {
            throw protocolError()
          }
          if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
            throw protocolError()
          const selected = { id: envelope.presentation_id, controller: new AbortController() }
          presentation = selected
          presentations.add(selected.id)
          const authorization = {
            url: envelope.url,
            deadline: Number(envelope.deadline),
            signal: selected.controller.signal,
          }
          // Reading close/result frames must continue while the host's UI is open.
          void Promise.resolve()
            .then(() => {
              if (presentation === selected && !selected.controller.signal.aborted)
                return options.onAuthorize?.(authorization)
            })
            .catch((error: unknown) => {
              if (
                completed ||
                terminal ||
                presentation !== selected ||
                selected.controller.signal.aborted
              )
                return
              const failure = property(error)
              finish(
                typeof failure.code === "string" && failure.code.startsWith("MCP_")
                  ? fail(
                      failure.code,
                      typeof failure.message === "string"
                        ? failure.message
                        : "The authorization presentation failed.",
                      failure.details,
                    )
                  : fail("MCP_AUTH_CANCELLED", "This authorization presentation was closed."),
              )
            })
          break
        }
        case "authorization-close":
          if (!presentation || envelope.presentation_id !== presentation.id) throw protocolError()
          closePresentation()
          break
        case "result":
          if (!Object.hasOwn(envelope, "result")) throw protocolError()
          terminal = { value: envelope.result }
          closePresentation()
          break
        case "error": {
          const error = property(envelope.error)
          if (typeof error.code !== "string" || !error.code || typeof error.message !== "string")
            throw protocolError()
          terminal = { error: fail(error.code, error.message, error.details) }
          closePresentation()
          break
        }
        default:
          throw protocolError()
      }
    }
    const req = request(
      {
        socketPath: paths.socket,
        path: "/v2/consumer",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
        },
      },
      (res) => {
        if (res.headers["content-type"] !== "application/x-ndjson") {
          finish(protocolError())
          return
        }
        const decoder = new TextDecoder("utf-8", { fatal: true })
        let pending = ""
        let size = 0
        res.on("data", (chunk: Buffer) => {
          if (completed) return
          size += chunk.length
          if (size > 64 * 1024 * 1024) {
            finish(
              fail("SERVICE_RESPONSE_TOO_LARGE", "The service response exceeded its wire limit."),
            )
            return
          }
          try {
            pending += decoder.decode(chunk, { stream: true })
            let newline = pending.indexOf("\n")
            while (newline !== -1) {
              frame(pending.slice(0, newline))
              pending = pending.slice(newline + 1)
              newline = pending.indexOf("\n")
            }
          } catch {
            finish(protocolError())
          }
        })
        const disconnected = () =>
          finish(
            fail(
              "SERVICE_UNAVAILABLE",
              "The consumer service disconnected before completing its response.",
            ),
          )
        res.on("error", disconnected)
        res.on("aborted", disconnected)
        res.on("end", () => {
          if (completed) return
          try {
            pending += decoder.decode()
            if (pending || !terminal) throw protocolError()
            finish(terminal.error, terminal.value)
          } catch {
            finish(protocolError())
          }
        })
      },
    )
    const abort = () => {
      req.destroy()
      finish(
        fail(
          "CANCELLED",
          "The local service wait was cancelled; shared preparation remains owned by the service.",
        ),
      )
    }
    timer = setTimeout(
      () => {
        req.destroy()
        finish(fail("SERVICE_WAIT_TIMEOUT", "The local service wait reached its deadline."))
      },
      Math.max(1, deadline - Date.now()),
    )
    timer.unref()
    req.on("error", (error) => {
      const code = property(error).code
      finish(
        fail(
          "SERVICE_UNAVAILABLE",
          "The user consumption service is unavailable. Installed files remain readable; start it with ntn-skills service start.",
          { reason: typeof code === "string" ? code : "connection_failed" },
        ),
      )
    })
    options.signal?.addEventListener("abort", abort, { once: true })
    req.end(payload)
  })
}

/** Only policy values cross here. Deadline and authorization capability belong
 * to the request envelope; the callback itself stays in the client. */
export function serviceOperationOptions(options: object): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(options)) {
    if (["env", "cwd", "signal", "onRequestMetrics", "onAuthorize", "deadline"].includes(key))
      continue
    if (typeof value === "function")
      throw fail("INVALID_ARGUMENT", "Functions are not consumer service options.")
    if (value !== undefined) result[key] = value
  }
  return result
}
