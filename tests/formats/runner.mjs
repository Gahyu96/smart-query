import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { gitWindowsPath } from "../../client-mcp/policy.mjs"
import { findBash } from "../../client-mcp/bash-path.mjs"
import { generateScript } from "../../structured-query/bash.mjs"


export function formatFixture(t, files = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-query-format-"))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  for (const [name, data] of Object.entries(files)) {
    const dest = path.join(cwd, name)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, data)
  }
  return cwd
}

export function rawBash(command, options = {}) {
  const bash = findBash()
  const env = { ...process.env, ...options.env }
  let prelude = ''
  if (process.platform === 'win32') {
    // MSYS DLLs must remain discoverable by Windows even when the *shell*
    // PATH deliberately hides jq/rg/etc. Use shell wrappers in restricted bins.
    const restricted = env.SMART_TEST_PATH
    env.PATH = [...gitWindowsPath(bash), env.PATH || env.Path].filter(Boolean).join(path.delimiter)
    delete env.Path
    if (restricted) prelude = 'PATH="$(cygpath -u "$SMART_TEST_PATH")"\n'
  }
  return spawnSync(bash, ["--noprofile", "--norc", "-s"], { ...options, env, input: prelude + command + "\n", windowsHide: true })
}
export function clientBash(cwd, command, env) {
  const result = rawBash(command, { cwd, encoding: "utf8", env: { ...process.env, ...env } })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, "")
  return result.stdout
}

export function query(cwd, queries, env) {
  const command = generateScript({ queries })
  assert.match(command, /^# cc-query-evidence:v2\n/)
  return clientBash(cwd, command, env)
}

// A real restricted PATH, rather than a stub that only pretends a tool is missing.
export function clientPath(cwd, tools) {
  const dir = fs.mkdtempSync(path.join(cwd, "bin-"))
  for (const tool of tools) {
    const source = clientBash(cwd, `command -v ${tool}`).trim()
    if (process.platform === "win32") {
      const quoted = source.replaceAll("'", "'\\''")
      fs.writeFileSync(path.join(dir, tool), `#!/bin/sh\nexec '${quoted}' "$@"\n`, {mode:0o755})
    } else fs.symlinkSync(source, path.join(dir, tool))
  }
  return process.platform === "win32" ? { SMART_TEST_PATH: dir } : { PATH: dir }
}

export function locationLines(out) {
  return out.split("\n").filter((line) => line.startsWith("loc["))
}
