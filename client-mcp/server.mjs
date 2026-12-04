#!/usr/bin/env node
import { loadPolicy } from "./policy.mjs"
import { execute, tool } from "./query.mjs"

import { parseArgs } from "node:util"

let policy
try {
  const { values } = parseArgs({ options: Object.fromEntries(["config", "max-bytes", "max-chars"].map((k) => [k, { type: "string" }])) })
  if (values.config === "") throw new Error("empty config path")
  policy = loadPolicy(process.env, process.cwd(), values)
}
catch (error) { console.error(`smart-query policy: ${error.message}`); process.exit(1) }

const supported = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"])
const send = (id, reply) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...reply }) + "\n")
const fail = (id, code, message) => send(id, { error: { code, message } })
async function* frames() {
  const max = 1024 * 1024
  let parts = [], bytes = 0
  for await (const chunk of process.stdin) {
    let i = 0
    while (i < chunk.length) {
      const nl = chunk.indexOf(10, i)
      const end = nl < 0 ? chunk.length : nl
      bytes += end - i
      if (bytes <= max) parts.push(chunk.subarray(i, end))
      else parts = []
      if (nl >= 0) {
        yield bytes <= max ? Buffer.concat(parts, bytes).toString("utf8") : null
        parts = []
        bytes = 0
      }
      i = end + 1
    }
  }
}
for await (const line of frames()) {
  if (line === null) { fail(null, -32600, "MCP frame exceeds 1 MiB"); continue }
  let message
  try { message = JSON.parse(line) } catch { fail(null, -32700, "Parse error"); continue }
  const id = message?.id
  if (message?.jsonrpc !== "2.0" || typeof message.method !== "string" ||
      (id !== undefined && typeof id !== "number" && typeof id !== "string")) {
    fail(null, -32600, "Invalid request")
    continue
  }
  if (id === undefined) continue // MCP notifications have no response.
  const ok = (result) => send(id, { result })
  switch (message.method) {
    case "initialize": {
      const asked = message.params?.protocolVersion
      ok({ protocolVersion: supported.has(asked) ? asked : "2025-11-25", capabilities: { tools: {} },
        serverInfo: { name: "smart-query", version: "2.0.0" } })
      break
    }
    case "ping": ok({}); break
    case "tools/list": ok({ tools: [tool] }); break
    case "tools/call":
      if (message.params?.name !== tool.name) { fail(id, -32602, "Unknown tool"); break }
      try { ok(await execute(message.params.arguments, policy)) }
      catch (error) {
        // Startup, frame and protocol errors are separate from tool result budgets.
        const args = message.params.arguments
        const cap = (v, n) => Number.isInteger(v) && v >= 512 ? Math.min(v, n) : n
        const b = cap(args?.max_bytes, policy.maxBytes), c = cap(args?.max_chars, policy.maxChars)
        let text = "", size = 0
        for (const ch of error.message) {
          size += Buffer.byteLength(ch)
          if (size > b || text.length + ch.length > c) break
          text += ch
        }
        ok({ content: [{ type: "text", text }], isError: true })
      }
      break
    default: fail(id, -32601, "Method not found")
  }
}
