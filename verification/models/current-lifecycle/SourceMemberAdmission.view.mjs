export const title = "One current candidate cache; classify members before dispatch"

const members = ["plain", "patched", "ready"]
const failures = (v) => [
  ...(members.some((m) => v.exposed[m] === "materializable" && v.observedVersion[m] !== 2)
    ? ["Unsupported cache version became actionable"]
    : []),
  ...(["candidate", "manager", "done"].includes(v.phase.patched) && v.exposed.patched !== "blocked"
    ? ["Transformed member appears writable"]
    : []),
  ...(v.phase.ready !== "new" && v.exposed.ready !== "ready"
    ? ["Ready content was downgraded"]
    : []),
  ...(members.some((m) => v.currentSlot[m] === 2 && v.cacheAddress[m] !== "selected")
    ? ["Candidate published under a foreign cache address"]
    : []),
  ...(members.some((m) => v.exposed[m] === "blocked" && v.requested.includes(m))
    ? ["Blocked candidate was dispatched"]
    : []),
  ...(v.writes.some((m) => m !== "plain") ? ["Manager accepted transformed bytes"] : []),
]
const complete = (v) => members.every((m) => v.phase[m] === "done") && v.forgedDone
export const state = (v) => {
  const broken = failures(v)
  if (broken.length) return broken.join("; ")
  if (complete(v)) return "Ready readable; blocked explained; plain member written"
  if (members.some((m) => v.phase[m] === "manager"))
    return "Manager independently checks selected bytes"
  if (members.some((m) => v.phase[m] === "candidate"))
    return "Use ready content or dispatch only materializable"
  if (members.some((m) => v.phase[m] === "fresh"))
    return "Fresh version two candidate at its exact address"
  if (members.some((m) => v.phase[m] === "lookup"))
    return "No usable cache; explicitly observe exact member metadata"
  return "Physical ready and one current candidate cache"
}
export const step = (action) =>
  ({
    ReadCandidate: "read only the accepted current protocol",
    Discover: "classify the member and publish version two at its exact address",
    ReadFresh: "reuse the fresh version two observation",
    Choose: "keep ready and blocked requests out of management",
    Manager: "verify original bytes before writing",
    ForgedManagerRequest: "reject a transformed request submitted directly",
    Done: "retain the explained results",
  })[action] ?? action
export const group = (v) =>
  failures(v).length ? "violation" : complete(v) ? "complete" : "progress"
export const colors = { violation: "pink", complete: "teal", progress: "blue" }
