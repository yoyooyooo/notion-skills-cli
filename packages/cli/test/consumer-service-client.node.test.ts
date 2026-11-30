import { createServer, type ServerResponse } from "node:http"
import { mkdtemp, realpath, mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { expect, test, vi } from "vitest"
import childProcess, { execFile } from "node:child_process"
import { syncBuiltinESMExports } from "node:module"
import { installConsumerService } from "../src/consumer-service-supervisor.ts"
import { fail } from "../../core/src/model.ts"
import { consumerServicePaths } from "../src/consumer-service-paths.ts"
import {
  consumerServiceRequest,
  CONSUMER_SERVICE_VERSION,
  type ConsumerServiceMethod,
  type ServiceCallOptions,
} from "../src/consumer-service-client.ts"

type WireRequest = {
  version: number
  id: string
  method: string
  roots: string
  deadline: number
  can_authorize: boolean
}
const frame = (request: WireRequest, message: object) =>
  JSON.stringify({
    version: request.version,
    id: request.id,
    method: request.method,
    roots: request.roots,
    ...message,
  }) + "\n"

async function reply(
  respond: (request: WireRequest, response: ServerResponse) => void | Promise<void>,
  run: (options: ServiceCallOptions) => Promise<void>,
) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "ntn-service-wire-"))
  const env = {
    NTN_SKILLS_HOME: join(root, "state"),
    NTN_SKILLS_CONFIG_HOME: join(root, "config"),
    NTN_SKILLS_CACHE_HOME: join(root, "cache"),
  }
  const failures: unknown[] = []
  const server = createServer((request, response) => {
    void (async () => {
      expect(request.url).toBe("/v2/consumer")
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as WireRequest
      expect(input.version).toBe(2)
      expect(Number.isSafeInteger(input.deadline)).toBe(true)
      response.writeHead(200, { "content-type": "application/x-ndjson" })
      await respond(input, response)
    })().catch((error: unknown) => {
      failures.push(error)
      response.destroy()
    })
  })
  await new Promise<void>((done, reject) => {
    server.once("error", reject)
    server.listen(consumerServicePaths(env).socket, done)
  })
  try {
    await run({ env })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    )
    expect(failures).toEqual([])
  }
}

test.each(["default scheduler", "explicit scheduler", "private entrypoint"])(
  "consumer supervisor preserves the queue boundary: %s",
  async (mode) => {
    await reply(
      (input, response) => {
        expect(["status", "stop"].includes(input.method)).toBe(true)
        response.end(
          frame(input, { type: "result", result: { running: input.method === "status" } }),
        )
      },
      async (options) => {
        const root = dirname(consumerServicePaths(options.env).root)
        const home = join(root, "home")
        const entrypoint = join(
          home,
          mode === "private entrypoint"
            ? "notion-skills-environments/task"
            : ".local/share/retained-cli",
          "cli.mjs",
        )
        await mkdir(dirname(entrypoint), { recursive: true })
        await writeFile(entrypoint, "// retained package entrypoint fixture\n")
        const scheduler = mode === "explicit scheduler" ? join(root, "shared-scheduler") : undefined
        const env = { ...options.env, HOME: home, NTN_SKILLS_SCHEDULER_ROOT: scheduler }
        const calls: string[] = []
        const previousEntrypoint = process.argv[1]
        const execute = vi
          .spyOn(childProcess, "execFile")
          .mockImplementation((file, args, _options, callback) => {
            if (
              !["/bin/launchctl", "systemctl"].includes(file) ||
              !Array.isArray(args) ||
              typeof callback !== "function"
            )
              throw new Error("Unexpected supervisor command invocation")
            calls.push(file)
            callback(null, "", "")
            return new childProcess.ChildProcess()
          })
        syncBuiltinESMExports()
        try {
          // Refuse to exercise the producer unless every OS command is intercepted.
          expect(Object.is(execFile, execute)).toBe(true)
          process.argv[1] = entrypoint
          if (mode === "private entrypoint") {
            await expect(installConsumerService(env)).rejects.toMatchObject({
              code: "SERVICE_INSTALL_UNSTABLE_PATH",
            })
            expect(calls.length).toBe(0)
            return
          }
          const result = await installConsumerService(env)
          expect(result.status).toEqual({ running: true })
          expect(result.definition.startsWith(home + "/")).toBe(true)
          const definition = await readFile(result.definition, "utf8")
          const configuredScheduler =
            process.platform === "darwin"
              ? /<key>NTN_SKILLS_SCHEDULER_ROOT<\/key><string>([^<]*)<\/string>/.exec(
                  definition,
                )?.[1]
              : /^Environment="NTN_SKILLS_SCHEDULER_ROOT=([^"\n]*)"$/m.exec(definition)?.[1]
          expect(configuredScheduler).toBe(scheduler)
          expect(definition.includes(entrypoint)).toBe(true)
          expect((await stat(result.definition)).mode & 0o777).toBe(0o600)
          expect(calls.length > 0).toBe(true)
        } finally {
          if (previousEntrypoint === undefined) process.argv.splice(1, 1)
          else process.argv[1] = previousEntrypoint
          execute.mockRestore()
          syncBuiltinESMExports()
        }
      },
    )
  },
)

test("consumer IPC v2 decodes split UTF-8 and reports one terminal result", async () => {
  await reply(
    async (input, response) => {
      expect(input.can_authorize).toBe(false)
      const bytes = Buffer.from(frame(input, { type: "result", result: { text: "授权 café" } }))
      const split = bytes.indexOf(Buffer.from("授")) + 1
      response.write(bytes.subarray(0, split))
      await new Promise((done) => setImmediate(done))
      response.end(bytes.subarray(split))
    },
    async (options) => {
      expect(await consumerServiceRequest("status", {}, options)).toEqual({ text: "授权 café" })
    },
  )
})

const invalid = [
  "version",
  "id",
  "method",
  "roots",
  "unknown-type",
  "old-json",
  "no-terminal",
  "two-terminals",
  "after-terminal",
  "bad-json",
  "missing-newline",
  "bad-utf8",
  "unsolicited-open",
  "unknown-close",
  "duplicate-open",
  "excess-deadline",
] as const
test.each(invalid)("consumer IPC rejects %s frames without a legacy reader", async (kind) => {
  let presented = 0
  await reply(
    (input, response) => {
      const result = { type: "result", result: { accepted: true } }
      const open = {
        type: "authorization-open",
        presentation_id: "owned-presentation",
        url: "https://example.com/authorize",
        deadline: input.deadline,
      }
      const valid = frame(input, result)
      switch (kind) {
        case "version":
          response.end(frame(input, { ...result, version: 1 }))
          break
        case "id":
          response.end(frame(input, { ...result, id: "another-request" }))
          break
        case "method":
          response.end(frame(input, { ...result, method: "consume" }))
          break
        case "roots":
          response.end(frame(input, { ...result, roots: "another-store" }))
          break
        case "unknown-type":
          response.end(frame(input, { ...result, type: "ready" }))
          break
        case "old-json":
          response.end(JSON.stringify({ ...input, ok: true, result: {} }))
          break
        case "no-terminal":
          response.end()
          break
        case "two-terminals":
          response.end(valid + valid)
          break
        case "after-terminal":
          response.end(valid + frame(input, open))
          break
        case "bad-json":
          response.end("{not-json}\n")
          break
        case "missing-newline":
          response.end(valid.trimEnd())
          break
        case "bad-utf8":
          response.end(Buffer.from([0xff, 0x0a]))
          break
        case "unsolicited-open":
          response.end(frame(input, open))
          break
        case "unknown-close":
          response.end(frame(input, { type: "authorization-close", presentation_id: "no-open" }))
          break
        case "duplicate-open":
          response.end(frame(input, open) + frame(input, open))
          break
        case "excess-deadline":
          response.end(frame(input, { ...open, deadline: input.deadline + 1 }))
          break
      }
    },
    async (options) => {
      const method: ConsumerServiceMethod = ["duplicate-open", "excess-deadline"].includes(kind)
        ? "contentSearch"
        : "status"
      await expect(
        consumerServiceRequest(
          method,
          {},
          {
            ...options,
            ...(method === "contentSearch"
              ? {
                  onAuthorize: async () => {
                    presented++
                  },
                }
              : {}),
          },
        ),
      ).rejects.toMatchObject({ code: "SERVICE_PROTOCOL_MISMATCH" })
      expect(presented).toBe(0)
    },
  )
})

test("a closed presentation cannot later reject a successful service result", async () => {
  let failLater!: () => void
  let uiSignal: AbortSignal | undefined
  await reply(
    async (input, response) => {
      expect(input.can_authorize).toBe(true)
      response.write(
        frame(input, {
          type: "authorization-open",
          presentation_id: "owned-presentation",
          url: "https://example.com/authorize",
          deadline: input.deadline,
        }),
      )
      while (!uiSignal) await new Promise((done) => setImmediate(done))
      response.write(
        frame(input, { type: "authorization-close", presentation_id: "owned-presentation" }),
      )
      response.end(frame(input, { type: "result", result: { ready: true } }))
    },
    async (options) => {
      const result = await consumerServiceRequest(
        "contentSearch",
        {},
        {
          ...options,
          onAuthorize: async (request) => {
            uiSignal = request.signal
            await new Promise<void>((_done, reject) => {
              failLater = () => reject(fail("MCP_AUTH_DENIED", "Late obsolete UI"))
            })
          },
        },
      )
      expect(result).toEqual({ ready: true })
      expect(uiSignal?.aborted).toBe(true)
      failLater()
      await new Promise((done) => setImmediate(done))
      expect(result).toEqual({ ready: true })
    },
  )
})

test("a disconnected stream aborts its presentation even while the UI callback remains pending", async () => {
  let uiSignal: AbortSignal | undefined
  await reply(
    async (input, response) => {
      response.write(
        frame(input, {
          type: "authorization-open",
          presentation_id: "owned-presentation",
          url: "https://example.com/authorize",
          deadline: input.deadline,
        }),
      )
      while (!uiSignal) await new Promise((done) => setImmediate(done))
      response.destroy()
    },
    async (options) => {
      await expect(
        consumerServiceRequest(
          "contentSearch",
          {},
          {
            ...options,
            onAuthorize: async (request) => {
              uiSignal = request.signal
              await new Promise<void>((done) =>
                request.signal.addEventListener("abort", () => done(), { once: true }),
              )
            },
          },
        ),
      ).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" })
      expect(uiSignal?.aborted).toBe(true)
    },
  )
})

test("consumer IPC bounds and validates client deadlines before submission", async () => {
  let received = 0
  await reply(
    (input, response) => {
      received++
      expect(input.deadline).toBeLessThanOrEqual(Date.now() + 360000)
      response.end(frame(input, { type: "result", result: null }))
    },
    async (options) => {
      for (const deadline of [NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])
        await expect(
          consumerServiceRequest("contentSearch", {}, { ...options, deadline }),
        ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" })
      expect(received).toBe(0)
      await expect(
        consumerServiceRequest("contentSearch", {}, { ...options, deadline: Date.now() - 1 }),
      ).rejects.toMatchObject({ code: "SERVICE_WAIT_TIMEOUT" })
      expect(received).toBe(0)
      await expect(
        consumerServiceRequest("status", {}, { ...options, onAuthorize: async () => {} }),
      ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" })
      expect(received).toBe(0)
      expect(
        await consumerServiceRequest(
          "contentSearch",
          {},
          { ...options, deadline: Date.now() + 86400000 },
        ),
      ).toBeNull()
      expect(received).toBe(1)
    },
  )
  expect(CONSUMER_SERVICE_VERSION).toBe(2)
})
