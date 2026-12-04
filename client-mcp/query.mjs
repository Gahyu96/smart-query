import { spawn } from "node:child_process"
import { generateScript, querySchema } from "../structured-query/bash.mjs"
import { checkBatch, checkItem } from "./policy.mjs"

export const tool = {
  name: "query",
  description: "Batch local read-only lookups for any LLM or MCP client. Supply the required queries array. Default 9888 bytes / 8000 UTF-16 units; configurable. On Windows, pass path/paths/cwd with forward slashes (e.g. C:/... or E:/...), not backslashes.",
  inputSchema: { ...querySchema, properties: { ...querySchema.properties,
    max_bytes: { type: "integer", minimum: 512, description: "Optional UTF-8 byte limit, capped at the server default." },
    max_chars: { type: "integer", minimum: 512, description: "Optional UTF-16 unit limit, capped at the server default." },
    cwd: { type: "string", description: "Optional absolute working directory for relative paths, subject to local policy. On Windows, use forward slashes (e.g. C:/...)." },
  } },
  annotations: { readOnlyHint: true, destructiveHint: false },
}

// Only this adapter knows the candidate's script-generation interface.
function queryStdout(queries, policy, deadline) {
  if (performance.now() >= deadline) throw new Error("query batch timed out")
  const command = generateScript({ queries, maxBytes: policy.maxBytes, maxChars: policy.maxChars })
  const env = { ...policy.shellEnv }
  if (queries.some((q) => q.op === "run" && q.argv[0] === "git")) Object.assign(env, {
    GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_PARAMETERS: "'core.fsmonitor=false' 'diff.external=' 'core.pager=cat' 'gpg.program=false' 'core.hooksPath=/dev/null' 'core.untrackedCache=false' 'submodule.recurse=false' 'diff.ignoreSubmodules=all' 'log.showSignature=false'",
  })
  // Stdin avoids argv limits and keeps script text out of local process listings.
  return new Promise((resolve, reject) => {
    const group = process.platform !== "win32"
    const child = spawn(policy.bash, ["--noprofile", "--norc", "-s"], {
      cwd: policy.cwd, env, windowsHide: true, detached: group, stdio: ["pipe", "pipe", "pipe"],
    })
    const chunks = []
    let bytes = 0
    const abort = (message) => {
      if (child.pid) {
        try { if (group) process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL") } catch {}
      }
      for (const pipe of child.stdio) pipe.destroy()
      reject(new Error(message))
    }
    const timer = setTimeout(() => abort("query batch timed out"), Math.max(1, deadline - performance.now()))
    child.stdout.on("data", (data) => {
      bytes += data.length
      if (bytes > Math.ceil(65536 * policy.maxBytes / 9888)) abort("local Bash exceeded output limit")
      else chunks.push(data)
    })
    child.stderr.resume()
    child.stdin.on("error", () => {})
    child.on("error", (e) => { clearTimeout(timer); reject(new Error(`local Bash failed: ${e.code ?? "spawn error"}`)) })
    child.on("close", (code, signal) => {
      clearTimeout(timer)
      if (code === 0) resolve(Buffer.concat(chunks).toString("utf8"))
      else reject(new Error(`local Bash exited with ${code ?? signal}`))
    })
    child.stdin.end(command + "\n")
  })
}

// Reserve the prefix first. Iterate code points only when the payload cannot fit.
function text({ note, maxBytes: BYTE_LIMIT, maxChars: CHAR_LIMIT }, stdout, isError = false) {
  const bytes = BYTE_LIMIT - Buffer.byteLength(note), units = CHAR_LIMIT - note.length
  if (stdout.length > units || Buffer.byteLength(stdout) > bytes) {
    const end = "\nOutput shortened.\n"
    let used = Buffer.byteLength(end), i = 0
    for (const ch of stdout) {
      used += Buffer.byteLength(ch)
      if (used > bytes || i + ch.length + end.length > units) break
      i += ch.length
    }
    stdout = stdout.slice(0, i) + end
  }
  return { content: [{ type: "text", text: note + stdout }], isError }
}
const hint = "Check the query and narrow the path."

export async function execute(args, settings, timeoutMs = 20_000) {
  const deadline = performance.now() + timeoutMs
  checkBatch(args)
  const effective = (key, ceiling) => {
    if (!(key in args)) return ceiling
    if (!Number.isInteger(args[key]) || args[key] < 512) throw new Error(`${key} must be an integer >= 512`)
    return Math.min(ceiling, args[key])
  }
  const BYTE_LIMIT = effective("max_bytes", settings.maxBytes ?? 9888)
  const CHAR_LIMIT = effective("max_chars", settings.maxChars ?? 8000)
  const policy = { ...settings.forRequest(args.cwd), maxBytes: BYTE_LIMIT, maxChars: CHAR_LIMIT }
  const failures = []
  const prepared = args.queries.map((q, i) => {
    try { failures[i] = null; return checkItem(q, policy) }
    catch (error) { failures[i] = error.code ? `path precheck failed (${error.code})` : error.message; return null }
  })
  if (!failures.some(Boolean)) return text(policy, await queryStdout(prepared, policy, deadline))

  // Non-denied batches retain the generator's exact stdout. For a mixed batch
  // we use its single-query mode so original positions do not depend on parsing
  // arbitrary file contents as batch headers. Preserve complete output lines.
  const total = args.queries.length
  const byteShare = Math.floor((BYTE_LIMIT - Buffer.byteLength(policy.note)) / total)
  const charShare = Math.floor((CHAR_LIMIT - policy.note.length) / total)
  const part = async (q, i) => {
    const prefix = `=== [${i + 1}/${total}] `
    const rejected = (reason) => `${prefix}rejected === ${reason}. ${hint}\n`
    if (failures[i]) return rejected(failures[i])
    let stdout
    try {
      stdout = (await queryStdout([q], policy, deadline)).replace(/^=== \[1\/1\] /m, prefix)
      const unread = stdout.lastIndexOf("\n未读目录:\n")
      if (unread >= 0) stdout = stdout.slice(0, unread) + stdout.slice(unread).replace(/^\[1\] /gm, `[${i + 1}] `)
    }
    catch (error) { failures[i] = error.message; return rejected(error.message) }
    if (Buffer.byteLength(stdout) <= byteShare && stdout.length <= charShare) return stdout
    const note = `Output shortened; ${hint}\n`
    let kept = ""
    for (const line of stdout.split(/(?<=\n)/)) {
      const next = kept + line + note
      if (Buffer.byteLength(next) > byteShare || next.length > charShare) break
      kept += line
    }
    return (kept || `${prefix}result ===\n`) + note
  }
  const parts = []
  for (const [i, q] of prepared.entries()) parts.push(await part(q, i))
  return text(policy, parts.join(""), failures.every(Boolean))
}
