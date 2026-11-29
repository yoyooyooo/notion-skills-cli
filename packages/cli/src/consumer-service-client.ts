import { request } from "node:http"
import { randomUUID } from "node:crypto"
import { fail, property } from "../../core/src/model.ts"
import type { OperationOptions } from "./operation-runtime.ts"
import { consumerServicePaths, serviceCredentialFingerprint } from "./consumer-service-paths.ts"

export const CONSUMER_SERVICE_VERSION = 1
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
}

/** The service owns work. Aborting this request detaches only this waiter. */
export async function consumerServiceRequest(
  method: ConsumerServiceMethod,
  input: unknown,
  options: ServiceCallOptions = {},
): Promise<unknown> {
  const paths = consumerServicePaths(options.env ?? process.env, options.cwd)
  const id = randomUUID()
  const deadline = options.deadline ?? Date.now() + (method === "status" ? 3000 : 840000)
  if (options.signal?.aborted)
    return Promise.reject(fail("CANCELLED", "The local service wait was cancelled."))
  const payload = JSON.stringify({
    version: CONSUMER_SERVICE_VERSION,
    id,
    method,
    input,
    roots: paths.identity,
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
    const finish = (error: unknown, value?: unknown) => {
      if (completed) return
      completed = true
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", abort)
      if (error) reject(error)
      else resolveResult(value)
    }
    const req = request(
      {
        socketPath: paths.socket,
        path: "/v1/consumer",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on("data", (chunk: Buffer) => {
          size += chunk.length
          if (size > 64 * 1024 * 1024) {
            req.destroy()
            finish(
              fail("SERVICE_RESPONSE_TOO_LARGE", "The service response exceeded its wire limit."),
            )
          } else chunks.push(chunk)
        })
        res.on("error", (error) => finish(error))
        res.on("end", () => {
          if (completed) return
          try {
            const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"))
            const envelope = property(value)
            if (
              envelope.version !== CONSUMER_SERVICE_VERSION ||
              envelope.id !== id ||
              envelope.method !== method ||
              envelope.roots !== paths.identity ||
              typeof envelope.ok !== "boolean"
            )
              throw fail(
                "SERVICE_PROTOCOL_MISMATCH",
                "The local service does not match this CLI/SDK. Restart the paired service.",
              )
            if (!envelope.ok) {
              const error = property(envelope.error)
              throw fail(
                typeof error.code === "string" ? error.code : "SERVICE_FAILED",
                typeof error.message === "string"
                  ? error.message
                  : "The local service operation failed.",
                error.details,
              )
            }
            finish(undefined, envelope.result)
          } catch (error) {
            finish(error)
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
    const timer = setTimeout(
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

/** Serializable operation policy; environment, callbacks and signal never cross IPC. */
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
