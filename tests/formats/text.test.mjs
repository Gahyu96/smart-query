import assert from "node:assert/strict"
import { test } from "node:test"
import text from "../../structured-query/formats/text.mjs"
import { clientBash, clientPath, formatFixture, locationLines, query } from "./runner.mjs"

const read = (path, end = 1) => ({ op: "read", path, start: 1, end })

test("v2 locates ordinary text, Markdown, source and a single over-budget line", (t) => {
  const cwd = formatFixture(t, {
    "notes.txt": "café\nlast",
    "guide.md": "# Heading\n\n- body\n",
    "src/main.py": "def f():\n    pass\n",
    "compact.css": "x".repeat(9000),
    "latin.txt": Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]),
  })
  const out = query(cwd, [read("notes.txt", 2), read("guide.md"), read("src/main.py"), read("compact.css"), read("latin.txt")])
  const locations = locationLines(out)
  assert.deepEqual(locations, [
    "loc[1] format=text bytes=10 lines=2 max=5 utf8=yes addr=line",
    "loc[1] format=markdown bytes=18 lines=3 max=9 utf8=yes addr=line",
    "loc[1] format=source bytes=18 lines=2 max=8 utf8=yes addr=line",
    "loc[1] format=minified-text bytes=9000 lines=1 max=9000 utf8=yes addr=col",
    "loc[1] format=text bytes=5 lines=1 max=4 utf8=no addr=line",
  ])
  assert.match(out, /\n1:café\n2:last\n/)
  assert.ok(Buffer.byteLength(out) < 7600)
  const columns = query(cwd, [{ op: "read", path: "compact.css", address: "3:6", format_hint: "minified-text" }])
  assert.match(columns, /format=minified-text .* addr=col\nxxxx\n$/)
  t.diagnostic(locations.join("\n"))
  const search = query(cwd, [{ op: "search", pattern: "pass", paths: ["src", "notes.txt"] }])
  assert.deepEqual(locationLines(search), [
    "loc[1] format=directory bytes=- lines=- max=- utf8=na addr=none",
    "loc[2] format=text bytes=10 lines=2 max=5 utf8=yes addr=line",
  ])
  assert.match(search, /main\.py \(1 处\)\n2:     pass/)
  t.diagnostic(locationLines(search).join("\n"))
})

test("text reference adapter exposes outline, structural search and addressed read", (t) => {
  const cwd = formatFixture(t, { "guide.md": "# Café\n\n- needle\nlast" })
  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${text.shell}\n${cmd}`)
  assert.equal(run("agy_text_outline guide.md"), "1\t7\n2\t0\n3\t8\n4\t4\n")
  assert.equal(run("agy_text_search guide.md NEEDLE 0 1 1 1"), "2\t0\t\n3\t8\t- needle\n4\t4\tlast\n")
  assert.equal(run("agy_text_read guide.md 2:3"), "\n- needle\n")
})

test("common layer falls back to magic without file and isolates missing jq", (t) => {
  const cwd = formatFixture(t, {
    "single.json": '{"secret":1}\n',
    "events.jsonl": '{"secret":1}\n{"secret":2}\n',
    "pretend.md": Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.from("never-leak")]),
    "opaque.txt": Buffer.from("never-leak\0\n"),
    "good.txt": "needle\n",
  })
  const env = clientPath(cwd, ["bash", "head", "wc", "tr", "cut", "awk", "od", "grep", "sort"])
  const out = query(cwd, [{ op: "read", path: "single.json", address: "$.secret" }, read("events.jsonl"), read("pretend.md"), read("opaque.txt"),
    { op: "search", pattern: "secret", paths: ["single.json", "events.jsonl"] },
    { op: "search", pattern: "needle", path: "good.txt" },
  ], env)
  assert.deepEqual(locationLines(out), [
    "loc[1] format=json bytes=13 lines=1 max=12 utf8=yes addr=jsonpath",
    "loc[1] format=jsonl bytes=26 lines=2 max=12 utf8=yes addr=jsonpath",
    "loc[1] format=elf bytes=14 lines=- max=- utf8=na addr=offset",
    "loc[1] format=binary bytes=12 lines=- max=- utf8=na addr=offset",
    "loc[1] format=json bytes=13 lines=1 max=12 utf8=yes addr=jsonpath",
    "loc[2] format=jsonl bytes=26 lines=2 max=12 utf8=yes addr=jsonpath",
    "loc[1] format=text bytes=7 lines=1 max=6 utf8=yes addr=line",
  ])
  assert.equal((out.match(/error: jq is missing on the client machine/g) ?? []).length, 4)
  assert.match(out, /apt install jq \/ brew install jq \/ Windows: winget install jqlang\.jq/)
  assert.doesNotMatch(out, /never-leak|"secret"/)
  assert.match(out, /good\.txt \(1 处\)\n1: needle/)
  t.diagnostic(locationLines(out).join("\n"))
})

test('missing jq permits JSON line reads but not addressed reads', t=>{
  const cwd=formatFixture(t,{'pkg.json':'{\n  "name": "hello"\n}\n'})
  const env=clientPath(cwd,['bash','head','wc','tr','cut','awk','od','grep','sort','stat'])
  const line=read('pkg.json',2), address={op:'read',path:'pkg.json',address:'$.name'}
  for (const qs of [[line],[line,address]]) {
    const out=query(cwd,qs,env); assert.match(out,/loc\[1\] format=json/); assert.match(out,/reading text lines/); assert.match(out,/2:  "name": "hello"/)
    if(qs.length===2) assert.match(out,/error: jq is missing/)
  }
})
