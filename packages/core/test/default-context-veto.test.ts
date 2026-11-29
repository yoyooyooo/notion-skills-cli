import { expect, test } from "bun:test"
import { importedDefaultContext, modelInvocationPolicy } from "../src/default-context-veto.ts"

const bytes = (value: string) => new TextEncoder().encode(value)
const main = (declaration: string) => bytes(`---\nname: example\n${declaration}\n---\n# Main\n`)

test("only a valid boolean true in the exact main frontmatter vetoes Default Context", () => {
  for (const declaration of ["disable-model-invocation: true", "disable-model-invocation: True"])
    for (const selected of [undefined, false, true]) {
      const content = main(declaration)
      expect(modelInvocationPolicy(content)).toBe("deny")
      expect(importedDefaultContext(content, selected)).toBe(false)
    }
  for (const content of [
    main("disable-model-invocation: false"),
    main("description: No declaration"),
    bytes("---\n---\n# Empty header\n"),
    bytes("# Main\ndisable-model-invocation: true\n"),
    bytes("---\nname: example\n---\ndisable-model-invocation: true\n"),
  ])
    for (const selected of [undefined, false, true]) {
      expect(modelInvocationPolicy(content)).toBe("allow")
      expect(importedDefaultContext(content, selected)).toBe(selected)
    }
  expect(
    modelInvocationPolicy(
      bytes("\uFEFF---\r\nname: example\r\ndisable-model-invocation: true\r\n---\r\n# Main\r\n"),
    ),
  ).toBe("deny")
})

test("unresolved main parsing leaves management incomplete instead of treating unknown as allow", () => {
  for (const content of [
    main('disable-model-invocation: "true"'),
    main("disable-model-invocation: yes"),
    main("disable-model-invocation: 1"),
    main("disable-model-invocation: null"),
    main("disable-model-invocation: true\ndisable-model-invocation: false"),
    main("description: [broken"),
    bytes("---\n- disable-model-invocation\n---\n# Main\n"),
    bytes("---\ndisable-model-invocation: true\n# Missing delimiter\n"),
    bytes("# Binary\0"),
    new Uint8Array([0xff]),
  ])
    for (const selected of [false, true]) {
      expect(modelInvocationPolicy(content)).toBe("unknown")
      expect(() => importedDefaultContext(content, selected)).toThrow(
        "Default Context is unchanged",
      )
    }
})
