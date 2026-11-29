import { Effect, Option } from "effect"
import { Argument, Command } from "effect/cli"
import { defineCommand } from "../../core/src/command-schema.ts"
import { selectedLibraryId } from "../../core/src/library-selection.ts"
import { fail, SkillsError, property } from "../../core/src/model.ts"
import { emit, libraryFlag, singleton } from "./command-options.ts"
import { consumerServiceRequest } from "./consumer-service-client.ts"
import {
  runConsumerService,
  readConsumerServiceConfiguration,
  writeConsumerServiceConfiguration,
} from "./consumer-service.ts"
import {
  startConsumerService,
  stopConsumerService,
  installConsumerService,
  consumerServiceResults,
} from "./consumer-service-supervisor.ts"

const invoke = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      error instanceof SkillsError
        ? error
        : fail("SERVICE_FAILED", "The user consumption service operation failed.", {
            cause: String(error),
          }),
  })
const emitResult = (value: unknown) => emit(property(value))
const serviceRun = defineCommand("run", {}, () => invoke(() => runConsumerService())).pipe(
  Command.withDescription(
    "Run the user consumption service in the foreground. A process-held writer lock excludes another owner for the same Store. User supervisors invoke this command.",
  ),
)
const serviceStart = defineCommand("start", {}, () =>
  Effect.flatMap(
    invoke(() => startConsumerService()),
    emitResult,
  ),
).pipe(
  Command.withDescription(
    "Install or start the user launchd/systemd service from this retained daily package. Repeating the same installation keeps the running service. SDK imports and Pi sessions never start it.",
  ),
)
const serviceInstall = defineCommand("install", {}, () =>
  Effect.flatMap(
    invoke(() => installConsumerService()),
    emitResult,
  ),
).pipe(
  Command.withDescription(
    "Bind the user supervisor to this retained CLI package. Updates a changed package path and restarts only this Store's service. Private task build paths are rejected.",
  ),
)
const serviceStop = defineCommand("stop", {}, () =>
  Effect.flatMap(
    invoke(() => stopConsumerService()),
    emitResult,
  ),
).pipe(
  Command.withDescription(
    "Stop this Store's supervised consumer and its owned work. Installed files, local views and accepted session references remain available.",
  ),
)
const serviceStatus = defineCommand("status", {}, () =>
  Effect.flatMap(
    invoke(() => consumerServiceRequest("status", {})),
    emitResult,
  ),
).pipe(
  Command.withDescription(
    "Read the live owner, configured Libraries, bounded results and actual aggregate remote work. No HTTP request to Notion is started.",
  ),
)
const serviceResults = defineCommand("results", {}, () =>
  Effect.flatMap(
    invoke(() => consumerServiceResults()),
    emitResult,
  ),
).pipe(
  Command.withDescription(
    "Read the latest 64 result summaries. When stopped, read the last durable status. Bodies and credentials are never recorded here.",
  ),
)
const serviceSync = defineCommand("sync", { library: libraryFlag }, (config) =>
  Effect.flatMap(
    invoke(() =>
      consumerServiceRequest("sync", { library: Option.getOrUndefined(config.library) }),
    ),
    emitResult,
  ),
).pipe(
  Command.withDescription(
    "Ask the independent service to observe configured Libraries and complete eligible Default installations and managed links. --library selects one exact registered Library. Shared waiters do not create another remote owner.",
  ),
)
const serviceConfigure = defineCommand(
  "configure",
  {
    libraries: Argument.String("library").pipe(Argument.atLeast(1)),
    interval: singleton(
      "interval-ms",
      "Metadata observation interval in milliseconds, 1000 through 86400000 (default 300000)",
    ),
    concurrency: singleton(
      "concurrency",
      "Concurrent content preparations, 1 through 8 (default 2)",
    ),
  },
  (config) =>
    Effect.gen(function* () {
      const libraries = yield* Effect.forEach(config.libraries, (library) =>
        selectedLibraryId(library),
      )
      const before = yield* invoke(() => readConsumerServiceConfiguration())
      const next = {
        ...before,
        libraries: [...new Set(libraries)],
        observe_interval_ms: Option.isSome(config.interval)
          ? Number(config.interval.value)
          : before.observe_interval_ms,
        preparation_concurrency: Option.isSome(config.concurrency)
          ? Number(config.concurrency.value)
          : before.preparation_concurrency,
      }
      if (
        !Number.isSafeInteger(next.observe_interval_ms) ||
        next.observe_interval_ms < 1000 ||
        next.observe_interval_ms > 86400000 ||
        !Number.isSafeInteger(next.preparation_concurrency) ||
        next.preparation_concurrency < 1 ||
        next.preparation_concurrency > 8
      )
        return yield* Effect.fail(
          fail(
            "INVALID_ARGUMENT",
            "Service interval or concurrency is outside the supported range.",
          ),
        )
      yield* emit({ configuration: yield* invoke(() => writeConsumerServiceConfiguration(next)) })
    }),
).pipe(
  Command.withDescription(
    "Set the user's exact local consumption Libraries and bounded execution policy. Credentials stay in the existing CLI configuration; no Pi cwd or first caller settings become the service configuration.",
  ),
)
export const serviceCommand = defineCommand("service").pipe(
  Command.withShortDescription("Manage the independent user consumption service"),
  Command.withDescription(
    "One service owns remote discovery, preparation, real file installation and Default link projection. Notion management writes remain in ctl. Local installed reads and instance references work while the service is stopped.",
  ),
  Command.withSubcommands([
    serviceStart,
    serviceStop,
    serviceStatus,
    serviceSync,
    serviceResults,
    serviceConfigure,
    serviceInstall,
    serviceRun,
  ]),
)
