import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { generateScript } from "../../structured-query/bash.mjs"
import { clientBash, formatFixture, query } from "./runner.mjs"

const read = (path, address, format_hint) => ({op:"read",path,...(address?{address}:{}),...(format_hint?{format_hint}:{})})
const cmd = (...queries) => generateScript({queries})
const size = (s) => {const n=Buffer.byteLength(s);assert.ok(n<=24*1024,`script is ${n} bytes`);return n}

test("generator loads just predicted formats and respects the 24 KiB cap", (t) => {
  const single=cmd(read("note.json","$.title"))
  const cwd = formatFixture(t, { "note.json": '{"title":"needle"}\n' })
  const hasJq = clientBash(cwd, "command -v jq || :").trim()
  assert.match(clientBash(cwd, single), hasJq ? /format=json .* addr=jsonpath\n"needle"\n$/ : /error: jq is missing/)
  const sizes={py:size(cmd(read("a.py"))),json:size(single),mixed:size(cmd(...["a.py","b.json","c.jsonl","d.html","e.xml","f.xlsx","g.pdf","h.ipynb"].map((f)=>read(f)))),directory:size(cmd({op:"search",path:"tree",pattern:"needle"}))}
  for (const ext of ["json","jsonl","js","md","html","xml","log","csv","tar","sqlite","parquet","pdf","elf","ipynb"]) size(cmd(read(`sample.${ext}`,"root")))
  const limits = { py: 4000, json: 8000, mixed: 14000, directory: 7000 }
  for (const [name, bytes] of Object.entries(sizes)) {
    assert.ok(bytes <= limits[name], `${name}: ${bytes} bytes exceeds ${limits[name]}`)
  }
  t.diagnostic(JSON.stringify(sizes))
})

test("compact text reads retain a complete child and never print a disguised binary", (t) => {
  const lines = Array.from({length: 14}, (_, i) => `def f${i}():\n    # ${"x".repeat(800)}\n`).join("")
  const cwd = formatFixture(t, {
    "a.py": lines, "fake.py": "%PDF-1.7\nSECRET\n", "opaque.py": Buffer.from("SECRET\0\n"),
  })
  const out = query(cwd, [read("a.py")])
  assert.match(out, /\n1:def f0\(\):\n2:    # x{800}\n/)
  assert.match(out, /拆出 14 块/)
  assert.ok(Buffer.byteLength(out) <= 9888 && out.length <= 8000)
  for (const [file, format] of [["fake.py", "pdf"], ["opaque.py", "binary"]]) {
    const out = query(cwd, [read(file)])
    assert.ok(out.includes(`format=${format}`))
    assert.doesNotMatch(out, /SECRET/)
  }
})

test("unknown client format retries by hint and compact HTML reads by heading", (t) => {
  const cwd=formatFixture(t,{payload:'{"title":"needle"}\n',"page.html":"<h1>Title</h1>\n<p>Body</p>\n"})
  const first=query(cwd,[read("payload","$.title")]);assert.match(first,/format=json.*\n(?:format=json 适配器未加载.*format_hint=json|error: jq is missing)/);assert.doesNotMatch(first,/needle/)
  const retry=query(cwd,[read("payload","$.title","json")]);assert.match(retry,clientBash(cwd,"command -v jq || :").trim() ? /needle/ : /error: jq is missing/)
  const html=query(cwd,[read("page.html","h1:Title")])
  assert.match(html,/format=html .* addr=line\nTitle\nBody\n$/)
  assert.doesNotMatch(html,/fallback-text|<h1>/)
})

test("git patch reads disable configured diff helpers", (t) => {
  const cwd = formatFixture(t, { "probe.txt": "before\n", ".gitattributes": "probe.txt diff=fixture\n" })
  const env = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }
  clientBash(cwd, `set -e
    git init -q --template=
    git add .gitattributes probe.txt
    git -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm initial
    printf 'committed\\n' > probe.txt
    git -c user.name=Fixture -c user.email=fixture@example.invalid commit -qam updated
    printf 'stashed\\n' > probe.txt
    git stash push -qm fixture
    printf 'working\\n' > probe.txt
    git config --local diff.external fixture-external-command-must-not-run
    git config --local diff.fixture.textconv fixture-textconv-command-must-not-run
    git config --local log.showSignature true
    git config --local format.pretty format:%G?`, env)
  const runGit = (sub, ...args) => ({ op: "run", argv: ["git", sub, ...args] })
  for (const [sub, args, expected] of [["diff", [], "working"], ["log", ["-1", "-p"], "committed"], ["show", ["HEAD"], "committed"], ["stash", ["show", "-p"], "stashed"], ["reflog", ["-p"], "committed"], ["reflog", ["show", "-p"], "committed"]]) {
    const q = runGit(sub, ...args, ...(["stash", "reflog"].includes(sub) ? [] : ["--", "probe.txt"]))
    const out = query(cwd, [q], env)
    assert.match(out, new RegExp(`^\\+${expected}$`, "m"))
    assert.doesNotMatch(out, /must-not-run|(?:fatal|error):/)
    for (const flag of ["--ext-diff", "--ext-di", "--textconv", "--textcon"]) {
      assert.throws(() => cmd(runGit(sub, ...(args[0] === "show" ? ["show"] : []), flag)), /run programs|run external programs/)
    }
  }
  for (const [sub, args] of [["blame", ["--", "probe.txt"]], ["grep", ["-e", "working", "--", "probe.txt"]]]) {
    const out = query(cwd, [runGit(sub, ...args)], env)
    assert.match(out, /working$/m)
    assert.doesNotMatch(out, /must-not-run|(?:fatal|error):/)
    for (const flag of ["--textconv", "--textcon"]) assert.throws(() => cmd(runGit(sub, flag)), /run external programs/)
  }
  for (const sub of ["log", "show", "rev-list", "reflog", "shortlog"]) {
    const argsFor = (...options) => runGit(sub, ...options, ...(["rev-list", "shortlog"].includes(sub) ? ["HEAD"] : []))
    for (const args of [["--show-signature"], ["--show-signatur"], ["--format=%G?"], ["--pretty=format:%GS"], ["--format", "%GK"], ["--pretty", "format:%G?"]]) {
      assert.throws(() => cmd(argsFor(...args)), /signature.*external programs/)
    }
    for (const option of ["--pretty", "--format"]) {
      assert.throws(() => cmd(argsFor(`${option}=custom`)), /pretty format must be built-in or explicit/)
      assert.throws(() => cmd(argsFor(option, "custom")), /pretty format must be built-in or explicit/)
      assert.doesNotThrow(() => cmd(argsFor(option, "oneline")))
    }
    const out = query(cwd, [argsFor("-1", "--format=%s")], env)
    assert.match(out, sub === "shortlog" ? /\nFixture \(1\):\n[ \t]+updated\n/ : /\nupdated\n/)
  }
  assert.match(query(cwd, [runGit("rev-list", "-1", "HEAD")], env), /\n[0-9a-f]{40,64}\n$/)
})

test("a synthetic oversized adapter is not sent and falls back to line reads", async (t) => {
  const cwd = formatFixture(t, { "page.html": "<h1>Title</h1>\n" })
  const copy = path.join(cwd, "structured-query")
  // A separate module graph exercises the real size classifier without changing production state.
  fs.cpSync(new URL("../../structured-query/", import.meta.url), copy, { recursive: true })
  const html = path.join(copy, "formats", "html.mjs")
  fs.writeFileSync(html, `export default {id:"html", shell:${JSON.stringify(`agy_html_detect() { : '${"x".repeat(25 * 1024)}'; }`)}}\n`)
  const { generateScript: render } = await import(pathToFileURL(path.join(copy, "bash.mjs")).href)
  const command = render({ queries: [read("page.html", "1")] })
  size(command)
  assert.doesNotMatch(command, /^agy_html_detect\(/m)
  assert.match(clientBash(cwd, command), /format=html .* addr=line adapter=fallback-text\n1:<h1>Title<\/h1>\n$/)
})
