import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { rawBash } from "../formats/runner.mjs"
import { findBash } from "../../client-mcp/bash-path.mjs"
import { generateScript, querySchema } from "../../structured-query/bash.mjs"
import { execute } from "../../client-mcp/query.mjs"
import { gitWindowsPath, loadPolicy } from "../../client-mcp/policy.mjs"

const clientBin = fileURLToPath(new URL("../../client-mcp/server.mjs", import.meta.url))
const sizes = {
  py: [{ op: "read", path: "a.py" }],
  json: [{ op: "read", path: "note.json", address: "$.title" }],
  directory: [{ op: "search", path: "tree", pattern: "needle" }],
}
const parity = { queries: [...sizes.py, ...sizes.json, ...sizes.directory, { op: "list", path: "tree", depth: 2 }] }

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-client-mcp-"))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cwd = path.join(root, "repo"), home = path.join(root, "home")
  fs.mkdirSync(path.join(cwd, "tree", "nested"), { recursive: true })
  fs.mkdirSync(path.join(home, ".ssh"), { recursive: true })
  fs.writeFileSync(path.join(cwd, "a.py"), "def greet():\n    return '你好 needle'\n")
  fs.writeFileSync(path.join(cwd, "note.json"), '{"title":"needle"}\n')
  fs.writeFileSync(path.join(cwd, "tree", "nested", "sample.txt"), "needle\nproof\n")
  return { root, cwd, home }
}

const rpc = (id, method, params) => ({ jsonrpc: "2.0", id, method, params })
const req = (id, queries, cwd) => rpc(id, "tools/call", { name: "query", arguments: { queries, cwd } })
function callLocal({ cwd, home }, messages, env = {}, argv = []) {
  if (process.platform === "win32") {
    const index = argv.indexOf('--config'), src = index < 0 ? env.SMART_QUERY_CONFIG || env.AGY_QUERY_CONFIG : argv[index+1]
    const config = path.join(home, 'test-policy.json')
    fs.writeFileSync(config, JSON.stringify({bash:findBash(), ...(src ? JSON.parse(fs.readFileSync(src,'utf8')) : {})}))
    if (index < 0) env = {...env,SMART_QUERY_CONFIG:config}; else {argv=[...argv];argv[index+1]=config}
  }
  const child = spawnSync(process.execPath, [clientBin, ...argv], { cwd, env: { ...process.env, HOME: home, SMART_QUERY_CONFIG: "", AGY_QUERY_CONFIG: "", ...env },
    input: messages.map((m) => JSON.stringify(m)).join("\n") + "\n", encoding: "utf8", timeout: 25_000 })
  assert.ifError(child.error)
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stderr, "")
  return child.stdout.trimEnd().split("\n").map(JSON.parse)
}
function runGeneratedScript(work, command) {
  const env = { HOME: work.home }
  if (process.platform === "win32") env.SMART_QUERY_CONFIG = path.join(work.home, "test-policy.json")
  // Compare identical toolsets, even when the login PATH contains extra format adapters.
  const { shellEnv } = loadPolicy(env, work.cwd).forRequest(work.cwd)
  const child = rawBash(command, { cwd: work.cwd, encoding: "utf8", env: shellEnv })
  assert.ifError(child.error)
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stderr, "")
  return child.stdout
}

test("local MCP stdio publishes the exact v2 schema, and read/search/list stdout matches the generated script byte for byte", (t) => {
  const work = fixture(t)
  const [init, list, reply] = callLocal(work, [rpc(1, "initialize", { protocolVersion: "2025-11-25" }),
    { jsonrpc: "2.0", method: "notifications/initialized" }, rpc(2, "tools/list"), req(3, parity.queries, work.cwd)])
  assert.equal(init.result.protocolVersion, "2025-11-25")
  const [published] = list.result.tools
  assert.equal(published.name, "query")
  const { cwd, max_bytes, max_chars, ...fields } = published.inputSchema.properties
  assert.equal(cwd.type, "string")
  assert.equal(init.result.serverInfo.name, "smart-query")
  assert.deepEqual(published.inputSchema.required, ["queries"])
  assert.match(published.description, /read-only.*(?:LLM|MCP client)/i)
  assert.match(cwd.description, /optional absolute.*local policy/i)
  assert.doesNotMatch(published.description + cwd.description, /bridge|agy/i)
  assert.deepEqual({ ...published.inputSchema, properties: fields }, querySchema)
  assert.equal(reply.result.isError, false)
  const stdout = reply.result.content[0].text
  assert.deepEqual(Buffer.from(stdout), Buffer.from(runGeneratedScript(work, generateScript(parity))))
  assert.match(stdout, /你好 needle/)
  assert.match(stdout, /nested\/sample\.txt|sample\.txt/)
  assert.match(stdout, /list tree depth 2/)
  assert.deepEqual(fs.readdirSync(work.cwd).sort(), ["a.py", "note.json", "tree"])
})

test("strict query, scoped paths and run guards deny items without executing them or losing valid neighbors", (t) => {
  const work = fixture(t)
  const secret = path.join(work.root, "outside.txt")
  for (const file of [secret, path.join(work.cwd, "tree", "nested", ".env.dev"), path.join(work.home, ".ssh", "secret"),
    path.join(work.home, "id_test"), path.join(work.home, "test.pem"), path.join(work.home, "custom.txt")]) fs.writeFileSync(file, "DO_NOT_RETURN")
  if (process.platform !== "win32") fs.symlinkSync(secret, path.join(work.cwd, "link.txt"))
  fs.symlinkSync(path.join(work.home, ".ssh"), path.join(work.cwd, "ssh-link"), process.platform === "win32" ? "junction" : "dir")
  fs.writeFileSync(path.join(work.cwd, ".ENV"), "DO_NOT_RETURN")
  fs.writeFileSync(path.join(work.cwd, "ID_ED25519"), "DO_NOT_RETURN")
  const config = path.join(work.root, "policy.json")
  fs.writeFileSync(config, JSON.stringify({ cwd: work.cwd, bash: findBash(), allowRoots: [work.home], denyPaths: ["~/custom.txt"] }))
  const read = (p) => ({ op: "read", path: p })
  const run = (...argv) => ({ op: "run", argv })
  const write = path.join(work.cwd, "unexpected.txt")
  const denied = [
    read(secret), read("link.txt"), read("ssh-link/secret"), read("~/.ssh/secret"), read("~/id_test"), read("~/test.pem"), read("~/custom.txt"),
    { op: "search", path: "tree", pattern: "DO_NOT_RETURN" }, { op: "list", path: "tree", depth: 2 },
    { op: "read", path: "a.py", end: "2" }, { op: "read", path: "a.py", command: "touch unexpected.txt" }, { op: "write", path: "a.py" },
    run("touch", write), run("sort", "-o", write, "a.py"), run("git", "-C", work.cwd, "status"), run("git", "-c", "core.fsmonitor=false", "status"),
    run("git", "diff", `--output=${write}`), run("head", "a.py;touch unexpected.txt"), run("head", "~/.ssh/secret"),
  ]
  denied.push(read(".ENV"), read("ID_ED25519"), { op: "ps" }, ...["docker", "systemctl", "journalctl", "ps", "ss", "lsof"].map((cmd) => run(cmd)),
    run("git", "diff", "--ext-diff"), run("git", "log", "--show-signature"), run("git", "show", "--textconv"), run("git", "log", "--format=%G?"))
  const invalid = rpc(99, "tools/call", { name: "query", arguments: { queries: sizes.py, unexpected: work.home } })
  const all = callLocal(work, [
    ...denied.map((q, i) => req(i, [q])), invalid, req(100, [read("a.py"), read("~/id_test"), run("pwd")]),
  ], { AGY_QUERY_CONFIG: config })
  for (const reply of all.slice(0, -1)) {
    assert.equal(reply.result.isError, true, JSON.stringify(reply))
    assert.doesNotMatch(reply.result.content[0].text, /DO_NOT_RETURN/)
  }
  const mixed = all.at(-1).result
  assert.equal(mixed.isError, false)
  assert.match(mixed.content[0].text, /\[1\/3\] read a\.py[\s\S]+\[2\/3\] rejected === path denied[^\n]+narrow the path[\s\S]+\[3\/3\] run pwd/)
  assert.ok(mixed.content[0].text.includes(rawBash("pwd", { cwd: work.cwd, encoding: "utf8" }).stdout.trim()))
  assert.equal(fs.existsSync(write), false)
  assert.equal(fs.readFileSync(path.join(work.cwd, "a.py"), "utf8"), "def greet():\n    return '你好 needle'\n")
})

test("only omitted cwd uses the default; invalid cwd rejects the whole batch before Bash", (t) => {
  const work = fixture(t)
  const next = path.join(work.cwd, "tree"), denied = path.join(next, "nested")
  fs.writeFileSync(path.join(next, "a.py"), "print('right workspace')\n")
  const config = path.join(work.root, "policy.json"), env = { AGY_QUERY_CONFIG: config }
  fs.writeFileSync(config, JSON.stringify({ denyPaths: [denied] }))
  const [a, b, omitted] = callLocal(work, [req(1, sizes.py, work.cwd), req(2, sizes.py, next), req(3, sizes.py)], env)
  for (const r of [a, b, omitted]) assert.equal(r.result.isError, false)
  assert.match(a.result.content[0].text, /你好 needle/)
  assert.match(b.result.content[0].text, /right workspace/)
  assert.doesNotMatch(b.result.content[0].text, /你好 needle/)
  assert.equal(omitted.result.content[0].text, "Note: request cwd not supplied; using MCP default cwd.\n" + a.result.content[0].text)

  const shell = path.join(work.root, "count-bash"), started = path.join(work.home, "started")
  fs.writeFileSync(shell, '#!/bin/sh\nprintf "started\\n" >> "$HOME/started"\nexec /bin/bash "$@"\n', { mode: 0o700 })
  fs.writeFileSync(config, JSON.stringify({ denyPaths: [denied], bash: process.platform === "win32" ? findBash() : shell }))
  const invalid = [work.home, path.join(work.cwd, "missing"), "tree", "", null, 42, path.join(work.cwd, "a.py"), denied]
  const queries = [...sizes.py, { op: "run", argv: ["pwd"] }]
  const [control, ...replies] = callLocal(work, [req(0, queries, work.cwd), ...invalid.map((cwd, i) => req(i + 1, queries, cwd))], env)
  assert.equal(control.result.isError, false)
  assert.match(control.result.content[0].text, /你好 needle/)
  assert.equal(replies.length, invalid.length)
  if (process.platform !== "win32") assert.equal(fs.readFileSync(started, "utf8"), "started\n") // only the valid control started Bash
  for (const { result } of replies) {
    assert.equal(result.isError, true)
    assert.match(result.content[0].text, /^request cwd rejected: ./)
    assert.doesNotMatch(result.content[0].text, /你好 needle|right workspace|using MCP default|Bash|===/)
  }
})

test("default cwd note shares the UTF-8 and UTF-16 budgets with success and mixed results", (t) => {
  const work = fixture(t)
  // Supply deterministic generator-sized stdout through the configured shell boundary.
  const shell = path.join(work.root, "fixture-bash"), config = path.join(work.root, "policy.json")
  fs.writeFileSync(shell, '#!/bin/sh\ncat >/dev/null\ncat payload\n', { mode: 0o700 })
  fs.writeFileSync(config, JSON.stringify({ bash: process.platform === "win32" ? findBash() : shell }))
  for (const [limit, line] of [["bytes", "中文😀\n"], ["units", "abcdefghijklmnopqrstuvwxyz012345中文😀\n"]]) {
    const count = Math.min(Math.floor(9888 / Buffer.byteLength(line)), Math.floor(8000 / line.length))
    const payload = line.repeat(count)
    fs.writeFileSync(path.join(work.cwd, "payload"), payload)
    if (process.platform === "win32") {
      const r=callLocal(work,[req(0,[{op:"tail",path:"payload",lines:300}])],{AGY_QUERY_CONFIG:config})[0].result
      assert.equal(r.isError,false); assert.match(r.content[0].text,/using MCP default cwd/)
      assert.ok(Buffer.byteLength(r.content[0].text)<=9888 && r.content[0].text.length<=8000); continue
    }
    const [raw, ok, mixed] = callLocal(work, [req(0, sizes.py, work.cwd), req(1, sizes.py),
      req(2, [...sizes.py, { op: "unknown" }])], { AGY_QUERY_CONFIG: config })
    assert.equal(raw.result.content[0].text, payload)
    const note = "Note: request cwd not supplied; using MCP default cwd.\n"
    assert.equal(Buffer.byteLength(note + payload) > 9888, limit === "bytes")
    assert.equal((note + payload).length > 8000, limit === "units")
    for (const { result } of [ok, mixed]) {
      const out = result.content[0].text
      assert.equal(result.isError, false)
      assert.ok(out.startsWith(note) && out.includes(line))
      assert.ok(Buffer.byteLength(out, "utf8") <= 9888 && out.length <= 8000)
      assert.ok(out.isWellFormed() && !out.includes("�"))
    }
    assert.match(mixed.result.content[0].text, /\[2\/2\] rejected/)
  }
})

test("configured cwd replaces launch cwd as an allowed root; canonical workspace aliases still work", (t) => {
  const work = fixture(t)
  const alias = path.join(work.root, "workspace-alias")
  fs.symlinkSync(work.cwd, alias, process.platform === "win32" ? "junction" : "dir")
  fs.writeFileSync(path.join(work.root, "outside.txt"), "outside launch directory fixture")
  const config = path.join(work.root, "policy.json")
  fs.writeFileSync(config, JSON.stringify({ cwd: work.cwd }))
  const [outside, allowed, absolute, missing] = callLocal({ ...work, cwd: work.root }, [
    req(1, [{ op: "read", path: path.join(work.root, "outside.txt") }], work.root),
    req(2, sizes.py, alias),
    req(3, [{ op: "read", path: path.join(alias, "a.py").split(path.sep).join("/") }], work.cwd),
    req(4, [{ op: "read", path: path.join(alias, "missing", "file").split(path.sep).join("/") }], work.cwd),
  ], { AGY_QUERY_CONFIG: config })
  assert.equal(outside.result.isError, true)
  assert.match(outside.result.content[0].text, /cwd rejected[\s\S]*outside allowed roots/)
  for (const reply of [allowed, absolute]) {
    assert.equal(reply.result.isError, false)
    assert.match(reply.result.content[0].text, /你好 needle/)
    assert.doesNotMatch(reply.result.content[0].text, /cwd rejected/)
  }
  assert.match(missing.result.content[0].text, /path not found/)
})

test("Windows Git Bash PATH supports both bin and usr\\bin installations", () => {
  const root = "C:\\Program Files\\Git"
  const expected = [`${root}\\usr\\bin`, `${root}\\mingw64\\bin`]
  assert.deepEqual(gitWindowsPath(`${root}\\bin\\bash.exe`), [...expected, `${root}\\bin`])
  assert.deepEqual(gitWindowsPath(`${root}\\usr\\bin\\bash.exe`), expected)
})

test("Git patch queries use native diff and never invoke configured external handlers", (t) => {
  const work = fixture(t)
  const git = (...argv) => {
    const result = spawnSync("git", ["-c", "user.name=Isolated Test", "-c", "user.email=isolated@example.invalid", ...argv],
      { cwd: work.cwd, env: { PATH: process.env.PATH, HOME: work.home }, encoding: "utf8" })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }
  git("init", "-q")
  fs.writeFileSync(path.join(work.cwd, ".gitattributes"), "a.py diff=fixture\n")
  git("add", "a.py", ".gitattributes")
  git("commit", "-qm", "initial")
  fs.appendFileSync(path.join(work.cwd, "a.py"), "# committed patch\n")
  git("add", "a.py")
  git("commit", "-qm", "patch")
  fs.appendFileSync(path.join(work.cwd, "a.py"), "# local patch\n")
  git("config", "diff.external", "/bin/false")
  git("config", "diff.fixture.textconv", "/bin/false")
  const requests = [["diff"], ["log", "-p", "-1"], ["show"]].map((args, i) => req(i, [{ op: "run", argv: ["git", ...args] }], work.cwd))
  const original = fs.readFileSync(path.join(work.cwd, ".git", "index"))
  const replies = callLocal(work, requests)
  for (const [i, reply] of replies.entries()) {
    assert.equal(reply.result.isError, false)
    assert.match(reply.result.content[0].text, i === 0 ? /\+\x23 local patch/ : /\+\x23 committed patch/)
    assert.doesNotMatch(reply.result.content[0].text, /fatal:|error:/)
  }
  assert.deepEqual(fs.readFileSync(path.join(work.cwd, ".git", "index")), original)
})

test("MCP Git reads enforce case-insensitive file exclusions in working and committed content", (t) => {
  const work = fixture(t)
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
      { cwd: work.cwd, env: { PATH: process.env.PATH, HOME: work.home }, encoding: "utf8" })
    assert.equal(result.status, 0, result.stderr)
  }
  git("init", "-q")
  const files = { ".ENV": "ENV_PRIVATE", "key.PEM": "PEM_PRIVATE", "tree/nested/ignore.log": "CUSTOM_PRIVATE", "a.py": "PUBLIC_CONTENT .ENV" }
  for (const [file, value] of Object.entries(files)) fs.writeFileSync(path.join(work.cwd, file), `${value} original\n`)
  git("add", "--", ...Object.keys(files))
  git("commit", "-qm", "initial")
  for (const [file, value] of Object.entries(files)) fs.appendFileSync(path.join(work.cwd, file), `${value} updated\n`)
  const config = path.join(work.root, "policy.json")
  fs.writeFileSync(config, JSON.stringify({ denyNames: ["ignore.*"] }))
  const denied = [["blame", ".ENV"], ["blame", "key.PEM"], ["grep", ".", ".ENV"], ["log", "-p", "--", ".ENV"],
    ["grep", "--", "PUBLIC_CONTENT", ".ENV"], ["grep", "-e", "PUBLIC_CONTENT", "--", ".ENV"]]
  const allowed = [["grep", "."], ["grep", "--", ".ENV"], ["grep", "--", "PUBLIC_CONTENT", "a.py"],
    ["grep", "-e", "PUBLIC_CONTENT", "--", "a.py"], ["show", "HEAD"], ["diff"], ["log", "-p", "HEAD~0"], ["blame", "a.py"]]
  const replies = callLocal(work, [...denied, ...allowed].map((argv, i) => req(i, [{ op: "run", argv: ["git", ...argv] }], work.cwd)),
    { AGY_QUERY_CONFIG: config })
  for (const [i, { result }] of replies.entries()) {
    assert.equal(result.isError, i < denied.length, JSON.stringify(result))
    assert.doesNotMatch(result.content[0].text, /ENV_PRIVATE|PEM_PRIVATE|CUSTOM_PRIVATE|fatal:/)
    if (i >= denied.length) assert.match(result.content[0].text, /PUBLIC_CONTENT/)
  }
})

test("denyPaths keeps unopened targets denied after workspace alias resolution", async (t) => {
  const work = fixture(t)
  const alias = path.join(work.root, "workspace-alias")
  fs.symlinkSync(work.cwd, alias, process.platform === "win32" ? "junction" : "dir")
  const config = path.join(work.root, "policy.json")
  const target = path.join(work.cwd, "later", "gone.txt")
  fs.writeFileSync(config, JSON.stringify({ cwd: alias, bash:findBash(), denyPaths: [path.join(alias, "later", "gone.txt")] }))
  const settings = loadPolicy({ HOME: work.home, AGY_QUERY_CONFIG: config }, work.root)
  assert.equal(fs.existsSync(target), false)
  fs.mkdirSync(path.dirname(target))
  fs.writeFileSync(target, "DENIED_FIXTURE\n")

  const policy = settings.forRequest(work.cwd)
  assert.ok(policy.gitExcludes().includes(":(exclude,icase,glob)later/gone.txt"))
  for (const file of ["later/gone.txt", target, path.join(alias, "later", "gone.txt")]) {
    const result = await execute({ cwd: work.cwd, queries: [{ op: "read", path: file.split(path.sep).join("/") }] }, settings)
    assert.equal(result.isError, true)
    assert.match(result.content[0].text, /path denied by local policy/)
    assert.doesNotMatch(result.content[0].text, /DENIED_FIXTURE/)
  }
})

test("local Bash does not inherit the MCP process's Git environment", (t) => {
  const work = fixture(t)
  const init = spawnSync("git", ["init", "-q"], { cwd: work.cwd, encoding: "utf8" })
  assert.equal(init.status, 0, init.stderr)
  const [reply] = callLocal(work, [req(1, [{ op: "run", argv: ["git", "rev-parse", "--show-toplevel"] }], work.cwd)],
    { GIT_DIR: path.join(work.home, "not-a-repo"), GIT_CONFIG_PARAMETERS: "invalid", BASH_ENV: "/dev/null" })
  assert.equal(reply.result.isError, false)
  assert.match(reply.result.content[0].text, /\/repo\n$/)
})

test("recursive scan budget fails closed inside project cwd", (t) => {
  const work = fixture(t)
  const many = path.join(work.cwd, "many")
  fs.mkdirSync(many)
  for (let i = 0; i <= 20_000; i++) fs.writeFileSync(path.join(many, String(i)), "")
  const [reply] = callLocal(work, [req(1, [{ op: "list", path: "many" }, ...sizes.py], work.cwd)])
  assert.equal(reply.result.isError, false)
  assert.match(reply.result.content[0].text, /\[1\/2\] rejected === directory exceeds precheck limits[^\n]*narrow the directory/)
  assert.match(reply.result.content[0].text, /\[2\/2\] read a\.py/)
})

test("mixed batch shares one Bash deadline", { skip: process.platform === "win32", timeout: 10_000 }, async (t) => {
  const work = fixture(t)
  const fakeBash = path.join(work.root, "slow-bash")
  const started = path.join(work.root, "started")
  fs.writeFileSync(fakeBash, "#!/bin/bash\nprintf 'started\\n' >> \"$STARTED\"\nsleep 30 & wait\n", { mode: 0o700 })
  const settings = { forRequest: () => ({ cwd: work.cwd, bash: fakeBash, note: "", shellEnv: { PATH: "/bin:/usr/bin", STARTED: started },
    target: () => ({ file: work.cwd, directory: true }) }) }
  // Let the real child start before advancing the test clock. The runner's
  // scheduling latency should not count against this deadline assertion.
  const launched = Promise.withResolvers()
  const poll = setInterval(() => {
    if (fs.statSync(started, { throwIfNoEntry: false })?.size) launched.resolve()
  }, 10)
  t.after(() => clearInterval(poll))
  const budget = 500
  let now = 0
  t.mock.method(performance, "now", () => now)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const pending = execute({ queries: [...sizes.py, { op: "unknown" }, ...sizes.py] }, settings, budget)
  await Promise.race([launched.promise, pending.then(() => assert.fail("batch finished before Bash started"))])
  now += budget
  t.mock.timers.tick(budget)
  const result = await pending
  assert.equal(result.isError, true)
  assert.equal(fs.readFileSync(started, "utf8"), "started\n")
  assert.match(result.content[0].text, /\[1\/3\] rejected === query batch timed out[\s\S]+\[3\/3\] rejected === query batch timed out/)
})

test("oversize stdio frame is rejected before JSON parsing, with the next request intact", (t) => {
  const work = fixture(t)
  const [bad, next] = callLocal(work, [rpc(1, "ping", { pad: "x".repeat(1024 * 1024) }), rpc(2, "ping")])
  assert.match(bad.error.message, /exceeds 1 MiB/)
  assert.deepEqual(next.result, {})
})

test('stdio ceilings: CLI > env > policy, per-call shrinking and clamping', t => {
  const w = fixture(t), big = [{op:'read',path:'a.py'}]
  fs.writeFileSync(path.join(w.cwd,'a.py'), ('x'.repeat(88)+'\n').repeat(190))
  const call = (n, cli=[], env={}) => {
    const m = req(1,big,w.cwd); Object.assign(m.params.arguments,n)
    return callLocal(w,[m],env,cli)[0].result
  }
  const bytes = result => { assert.equal(result.isError,false); return Buffer.byteLength(result.content[0].text) }
  const cfg = path.join(w.root,'policy.json'); fs.writeFileSync(cfg, JSON.stringify({maxBytes:2200,bash:findBash()}))
  const policy = {SMART_QUERY_CONFIG:cfg,AGY_QUERY_CONFIG:'bad-file'}
  const base=path.join(w.root,'base.json'); fs.writeFileSync(base,JSON.stringify({bash:findBash()}))
  const plain=loadPolicy({SMART_QUERY_CONFIG:base},w.cwd)
  assert.deepEqual([plain.maxBytes,plain.maxChars],[9888,8000])
  const c = loadPolicy({SMART_QUERY_CONFIG:base,SMART_QUERY_MAX_CHARS:'3000'},w.cwd); assert.deepEqual([c.maxBytes,c.maxChars],[12000,3000])
  assert.equal(loadPolicy(policy,w.cwd).maxChars,2200)
  const argv = ['--max-bytes','24000','--config',cfg]
  const env = {...policy, SMART_QUERY_MAX_BYTES:'3200'}
  const wide = bytes(call({},argv,env)); assert.ok(wide>15000 && wide<=24000)
  assert.ok(bytes(call({max_bytes:1200},argv,env))<=1200)
  assert.ok(call({max_chars:512},argv,env).content[0].text.length<=512)
  assert.equal(bytes(call({max_bytes:999999},argv,env)),wide)
  fs.writeFileSync(path.join(w.cwd,'a.py'), ('x'.repeat(410)+'\n').repeat(190))
  assert.ok(bytes(call({},['--max-bytes','90000'],env)) > 65536)
  assert.ok(bytes(call({},[],env))<=3200)
  for (const n of [1,1200.5,'1200']) assert.equal(call({max_bytes:n}).isError,true)
  for (const n of ['0','Infinity','262145','']) assert.throws(()=>loadPolicy({SMART_QUERY_MAX_BYTES:n},w.cwd),/integer/)
  assert.throws(()=>loadPolicy({SMART_QUERY_MAX_CHARS:'262144'},w.cwd),/derived maxBytes/)
  const bad=spawnSync(process.execPath,[clientBin,'--max-bytes','511'],{cwd:w.cwd,encoding:'utf8'}); assert.notEqual(bad.status,0); assert.match(bad.stderr,/integer/)
})

test('installer dry-run shows pinned Node, allowed roots and alwaysLoad without writing', t=>{
  const w=fixture(t), cfg=path.join(w.root,'policy.json')
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('../../install.mjs',import.meta.url)),'--config',cfg,'--root',w.cwd,'--root',w.home,'--max-bytes','24000','--dry-run'],{encoding:'utf8',cwd:w.cwd})
  assert.equal(r.status,0,r.stderr); const plan=JSON.parse(r.stdout); assert.equal(plan.server.command,process.execPath); assert.equal(plan.server.alwaysLoad,true)
  assert.deepEqual(plan.policy.allowRoots,[fs.realpathSync(w.home)]); assert.equal(fs.existsSync(cfg),false)
})

test('installer exercises real stdio, registers argv without shell splitting, preserves policy', {skip:process.platform==='win32' && 'POSIX fake Claude executable'}, t=>{
  const w=fixture(t), exe=path.join(w.root,'claude'), log=path.join(w.root,'argv'), cfg=path.join(w.home,'policy.json')
  fs.writeFileSync(exe,`#!${process.execPath}\nimport('node:fs').then(fs=>fs.appendFileSync(process.env.LOG,JSON.stringify(process.argv.slice(2))+'\\n'));`,{mode:0o700})
  const alias=path.join(w.root,'workspace-alias'); fs.symlinkSync(w.cwd,alias,'dir')
  const args=[fileURLToPath(new URL('../../install.mjs',import.meta.url)),'--root',alias,'--config',cfg,'--max-bytes','24000']
  const run=()=>{const r=spawnSync(process.execPath,args,{env:{...process.env,PATH:w.root+':'+process.env.PATH,HOME:w.home,LOG:log},cwd:w.cwd,encoding:'utf8'});assert.equal(r.status,0,r.stderr)}
  run(); const p=JSON.parse(fs.readFileSync(cfg));assert.equal(p.cwd,fs.realpathSync(w.cwd));p.denyNames=['fixture-secret.pem'];fs.writeFileSync(cfg,JSON.stringify(p));run()
  assert.deepEqual(JSON.parse(fs.readFileSync(cfg)),p);const calls=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(calls[0],['mcp','remove','smart-query','-s','user']);assert.deepEqual(calls[1].slice(0,-1),['mcp','add-json','-s','user','smart-query'])
  const server=JSON.parse(calls[1].at(-1));assert.equal(server.alwaysLoad,true);assert.deepEqual(server.args.slice(-4),['--config',cfg,'--max-bytes','24000'])
})

test('json and jsonl unread-index line-range addresses round-trip without invalid jsonpath error', t => {
  const w = fixture(t)
  const sample = { entries: Array.from({ length: 30 }, (_, i) => ({ index: i + 1, label: `row-${i + 1}`, value: 'payload' })) }
  fs.writeFileSync(path.join(w.cwd, 'big.json'), JSON.stringify(sample, null, 2) + '\n')
  fs.writeFileSync(path.join(w.cwd, 'events.jsonl'), '{"id":1}\n{"id":2}\n{"id":3}\n')

  const first = callLocal(w, [req(1, [{ op: 'read', path: 'big.json', start: 1, end: 120 }], w.cwd).params.arguments ? rpc(1, 'tools/call', { name: 'query', arguments: { queries: [{ op: 'read', path: 'big.json', start: 1, end: 120 }], cwd: w.cwd, max_bytes: 900 } }) : null])[0].result
  assert.equal(first.isError, false)
  const match = first.content[0].text.match(/big\.json @ (\d+:\d+) \| .* \| fp=(-?\d+:\d+)/)
  assert.ok(match, `expected line-range unread index entry, got:\n${first.content[0].text}`)
  const [, addr, fp] = match

  const hasJq = !first.content[0].text.includes('jq unavailable')

  const single = callLocal(w, [req(1, [{ op: 'read', path: 'big.json', address: addr, fingerprint: fp }], w.cwd)])[0].result
  assert.equal(single.isError, false)
  assert.doesNotMatch(single.content[0].text, /invalid jsonpath|jq is missing/)
  assert.match(single.content[0].text, /^\d+:/m)

  const batch = callLocal(w, [req(1, [
    { op: 'read', path: 'big.json', address: addr },
    { op: 'read', path: 'events.jsonl', address: '2:2' },
  ], w.cwd)])[0].result
  assert.equal(batch.isError, false)
  assert.doesNotMatch(batch.content[0].text, /invalid jsonpath/)
  assert.match(batch.content[0].text, /^\d+:/m)
  if (hasJq) assert.match(batch.content[0].text, /\{"id":2\}/)
  else assert.match(batch.content[0].text, /jq is missing/)

  for (const bad of ['notroot', '0', '0:5']) {
    const invalid = callLocal(w, [req(1, [{ op: 'read', path: 'big.json', address: bad }], w.cwd)])[0].result
    assert.match(invalid.content[0].text, hasJq ? /invalid jsonpath/ : /jq is missing/)
  }
})
