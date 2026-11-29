import { fail } from "./model.ts"
import { parseYaml } from "./yaml.ts"

export type ModelInvocationPolicy = "allow" | "deny" | "unknown"

/** Read only the exact main file after its identity and mapping are established.
 * Supporting files cannot change the enclosing Skill's default eligibility. */
export function modelInvocationPolicy(bytes: Uint8Array): ModelInvocationPolicy {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    if (text.includes("\0")) return "unknown"
    if (!/^---(?:\r?\n|$)/u.test(text)) return "allow"
    const header = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/mu.exec(text)?.[1]
    if (header === undefined) return "unknown"
    const metadata = parseYaml(header)
    if (metadata === null || metadata === undefined) return "allow"
    if (typeof metadata !== "object" || Array.isArray(metadata)) return "unknown"
    if (!("disable-model-invocation" in metadata)) return "allow"
    const value = metadata["disable-model-invocation"]
    return value === true ? "deny" : value === false ? "allow" : "unknown"
  } catch {
    return "unknown"
  }
}

/** A successful allow preserves the selected management value. Removing a deny
 * never turns a previous false back on. Unknown is an unfinished management
 * result, not permission to publish default eligibility. */
export function importedDefaultContext(
  main: Uint8Array,
  selected: boolean | undefined,
): boolean | undefined {
  const policy = modelInvocationPolicy(main)
  if (policy === "unknown")
    throw fail(
      "DEFAULT_CONTEXT_VETO_UNKNOWN",
      "The exact main file has invalid UTF-8 or model-invocation frontmatter. Default Context is unchanged; correct the input before completing this management operation.",
    )
  return policy === "deny" ? false : selected
}
