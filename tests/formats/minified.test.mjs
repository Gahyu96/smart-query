import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import minified from "../../structured-query/formats/minified.mjs"
import { rawBash, clientBash, clientPath, formatFixture } from "./runner.mjs"

const runMinified = (cwd, cmd, env) =>
  clientBash(cwd, `export LC_ALL=C\n${minified.shell}\n${cmd}`, env)

const runMinifiedRaw = (cwd, cmd, env) =>
  rawBash(`export LC_ALL=C\n${minified.shell}\n${cmd}`, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
  })

test("minified adapter exports id and clean shell without unexpanded placeholders", () => {
  assert.equal(minified.id, "minified")
  assert.equal(typeof minified.shell, "string")
  assert.equal(minified.shell.includes("\\${"), false)
})

test("detect matches single over-budget text/source/html/utf8=no and rejects json, short, multi-line, binary and unknown stats", (t) => {
  const cwd = formatFixture(t)

  const hits = [
    ["compact.css", "text", "text/css", "12000", "1", "12000", "yes", "9888"],
    ["bundle.min.js", "source", "text/javascript", "50000", "1", "50000", "yes", "9888"],
    ["page.min.html", "html", "text/html", "15000", "1", "15000", "yes", "9888"],
    ["latin.txt", "text", "text/plain", "12000", "1", "12000", "no", "9888"],
    ["unknown-cap.txt", "text", "text/plain", "12000", "1", "12000", "yes", "-"],
  ]
  for (const args of hits) {
    const out = runMinified(cwd, `agy_minified_detect ${args.map((a) => `'${a}'`).join(" ")}`)
    assert.equal(out, "minified-text\tcol\tawk\n", `expected hit for ${args[0]}`)
  }

  const misses = [
    ["data.min.json", "json", "application/json", "20000", "1", "20000", "yes", "9888"],
    ["events.jsonl", "jsonl", "application/x-ndjson", "20000", "1", "20000", "yes", "9888"],
    ["nb.ipynb", "ipynb", "application/json", "20000", "1", "20000", "yes", "9888"],
    ["mime-json.txt", "text", "application/json", "20000", "1", "20000", "yes", "9888"],
    ["small.css", "text", "text/css", "100", "1", "100", "yes", "9888"],
    ["exact-cap.css", "text", "text/css", "9888", "1", "9888", "yes", "9888"],
    ["multi.js", "source", "text/javascript", "20000", "5", "15000", "yes", "9888"],
    ["unknown-lines.txt", "text", "text/plain", "20000", "-", "20000", "yes", "9888"],
    ["unknown-max.txt", "text", "text/plain", "20000", "1", "-", "yes", "9888"],
    ["bin.dat", "binary", "application/octet-stream", "20000", "-", "-", "na", "9888"],
    ["dir", "directory", "", "-", "-", "-", "na", "9888"],
    ["missing.txt", "missing", "", "-", "-", "-", "na", "9888"],
  ]
  for (const args of misses) {
    const res = runMinifiedRaw(cwd, `agy_minified_detect ${args.map((a) => `'${a}'`).join(" ")}`)
    assert.equal(res.status, 1, `expected status 1 for ${args[0]}`)
    assert.equal(res.stdout, "", `expected empty stdout for ${args[0]}`)
    assert.equal(res.stderr, "", `expected empty stderr for ${args[0]}`)
  }
})

test("detect still declares requiredTools when awk is absent from PATH", (t) => {
  const cwd = formatFixture(t)
  const env = clientPath(cwd, ["bash"])
  const out = runMinified(cwd, "agy_minified_detect compact.css text text/css 12000 1 12000 yes 9888", env)
  assert.equal(out, "minified-text\tcol\tawk\n")
})

test("outline chunks into 2000-char blocks and handles parentAddress and empty files", (t) => {
  const cwd = formatFixture(t, {
    "app.min.js": "a".repeat(4500),
    "empty.js": "",
  })
  assert.equal(
    runMinified(cwd, "agy_minified_outline app.min.js"),
    "1:2000\t2000\n2001:4000\t2000\n4001:4500\t500\n",
  )
  assert.equal(
    runMinified(cwd, "agy_minified_outline app.min.js 1:4500"),
    "1:2000\t2000\n2001:4000\t2000\n4001:4500\t500\n",
  )
  assert.equal(
    runMinified(cwd, "agy_minified_outline app.min.js 1001:4500"),
    "1001:3000\t2000\n3001:4500\t1500\n",
  )
  assert.equal(runMinified(cwd, "agy_minified_outline app.min.js 1:2000"), "")
  assert.equal(runMinified(cwd, "agy_minified_outline app.min.js 2001:6000"), "2001:4000\t2000\n4001:4500\t500\n")
  assert.equal(runMinified(cwd, "agy_minified_outline app.min.js 3001:6000"), "")
  assert.equal(runMinified(cwd, "agy_minified_outline app.min.js invalid"), "")
  assert.equal(runMinified(cwd, "agy_minified_outline empty.js"), "")
})

test("read returns exact column slices, preserves percent signs, handles special filenames and rejects invalid addresses", (t) => {
  const cwd = formatFixture(t, {
    "style.min.css": "body{width:100%;color:#abc}tail",
    "-dash.min.js": "var x='dash';",
    "space name.min.js": "var y='space';",
  })
  assert.equal(runMinified(cwd, "agy_minified_read style.min.css 6:16"), "width:100%;")
  assert.equal(runMinified(cwd, "agy_minified_read style.min.css 1"), "b")
  assert.equal(runMinified(cwd, "agy_minified_read style.min.css 28:999"), "tail")
  assert.equal(runMinified(cwd, "agy_minified_read style.min.css 500:600"), "")
  assert.equal(runMinified(cwd, "agy_minified_read -dash.min.js 1:5"), "var x")
  assert.equal(runMinified(cwd, "agy_minified_read 'space name.min.js' 1:5"), "var y")

  for (const bad of ["0:5", "5:2", "abc", ""]) {
    const res = runMinifiedRaw(cwd, `agy_minified_read style.min.css '${bad}'`)
    assert.notEqual(res.status, 0, `expected failure for address ${bad}`)
    assert.equal(res.stdout, "")
  }
})

test("search supports literal, regex, ignoreCase, context, maxMatches, anchors and single-line snippets", (t) => {
  const prefix = "head_" + "a".repeat(200)
  const mid = "b".repeat(200)
  const content = `${prefix}NeedleOne${mid}needleTwo${mid}tail_head${mid}NEEDLE3`
  const cwd = formatFixture(t, {
    "bundle.min.js": content,
    "multiline.txt": "alpha\tline1\nneedleHit\nomega",
  })

  // Case-sensitive literal
  const exact = runMinified(cwd, "agy_minified_search bundle.min.js NeedleOne 0 0 0 5")
  const [addr1, bytes1, snip1] = exact.trimEnd().split("\t")
  assert.equal(Number(bytes1), Buffer.byteLength(snip1))
  assert.ok(snip1.includes("NeedleOne"))
  assert.equal(runMinified(cwd, `agy_minified_read bundle.min.js '${addr1}'`), snip1)

  // Case-insensitive literal with maxMatches=2
  const icHits = runMinified(cwd, "agy_minified_search bundle.min.js needle 0 1 0 2")
    .trimEnd()
    .split("\n")
  assert.equal(icHits.length, 2)
  assert.ok(icHits[0].includes("NeedleOne"))
  assert.ok(icHits[1].includes("needleTwo"))

  // Context expands centered window
  const ctx0 = runMinified(cwd, "agy_minified_search bundle.min.js needleTwo 0 0 0 1").trimEnd().split("\t")[2]
  const ctx2 = runMinified(cwd, "agy_minified_search bundle.min.js needleTwo 0 0 2 1").trimEnd().split("\t")[2]
  assert.ok(ctx2.length > ctx0.length)

  // Case-insensitive regex with character classes
  const rxIcHits = runMinified(cwd, "agy_minified_search bundle.min.js 'NEEDLE[OT][A-Z][A-Z]' 1 1 0 5")
    .trimEnd()
    .split("\n")
  assert.equal(rxIcHits.length, 2)
  assert.ok(rxIcHits[0].includes("NeedleOne"))
  assert.ok(rxIcHits[1].includes("needleTwo"))

  // Regex with ^ anchor only matches start for ^branch, still matches later alternation
  const rxHits = runMinified(cwd, "agy_minified_search bundle.min.js '^head|NEEDLE[0-9]' 1 0 0 5")
    .trimEnd()
    .split("\n")
  assert.equal(rxHits.length, 2)
  assert.ok(rxHits[0].startsWith("1:"))
  assert.ok(rxHits[1].includes("NEEDLE3"))

  // Empty pattern returns one bounded prefix hit; maxMatches=0 returns empty
  const emptyPat = runMinified(cwd, "agy_minified_search bundle.min.js '' 0 0 0 5").trimEnd()
  assert.equal(emptyPat.split("\n").length, 1)
  assert.ok(emptyPat.startsWith("1:"))
  assert.equal(runMinified(cwd, "agy_minified_search bundle.min.js NeedleOne 0 0 0 0"), "")

  // Greedy regex does not dump unbounded snippet
  const greedy = runMinified(cwd, "agy_minified_search bundle.min.js 'NeedleOne.*NEEDLE3' 1 0 0 1")
    .trimEnd()
    .split("\t")[2]
  assert.ok(greedy.length < 300)

  // Zero matches exits 0 with empty stdout
  assert.equal(runMinified(cwd, "agy_minified_search bundle.min.js NO_SUCH_TOKEN 0 0 0 5"), "")

  // Multiline/tab sanitization keeps snippet on one line without tabs
  const ml = runMinified(cwd, "agy_minified_search multiline.txt needleHit 0 0 0 5").trimEnd()
  assert.equal(ml.includes("\n"), false)
  const mlParts = ml.split("\t")
  assert.equal(mlParts.length, 3)
  assert.equal(Number(mlParts[1]), Buffer.byteLength(mlParts[2]))
  assert.equal(mlParts[2], "alpha line1 needleHit omega")
})

test("Chinese and multi-byte UTF-8 characters are never split across outline, read, and search", (t) => {
  const unit = "a中🚀é" // 4 chars: 1 + 3 + 4 + 2 = 10 bytes
  const body = unit.repeat(600) + "中文锚点" + unit.repeat(100) // 2400 + 4 + 400 = 2804 chars
  const cwd = formatFixture(t, { "utf8.min.js": body })

  // Exact multi-byte character range reads
  assert.equal(runMinified(cwd, "agy_minified_read utf8.min.js 1:4"), "a中🚀é")
  assert.equal(runMinified(cwd, "agy_minified_read utf8.min.js 2:3"), "中🚀")
  assert.equal(runMinified(cwd, "agy_minified_read utf8.min.js 3:3"), "🚀")

  // Outline chunks on character boundaries and byte counts match actual UTF-8 byte lengths
  const chars = Array.from(body)
  const outlineLines = runMinified(cwd, "agy_minified_outline utf8.min.js").trimEnd().split("\n")
  assert.equal(outlineLines.length, 2)
  assert.equal(outlineLines[0], `1:2000\t${Buffer.byteLength(chars.slice(0, 2000).join(""))}`)
  assert.equal(outlineLines[1], `2001:2804\t${Buffer.byteLength(chars.slice(2000).join(""))}`)

  const part1 = runMinified(cwd, "agy_minified_read utf8.min.js 1:2000")
  const part2 = runMinified(cwd, "agy_minified_read utf8.min.js 2001:2804")
  assert.equal(part1, chars.slice(0, 2000).join(""))
  assert.equal(part2, chars.slice(2000).join(""))
  assert.equal(part1 + part2, body)

  // Search for Chinese keyword past column 2400 gives exact character-column address and intact UTF-8 snippet
  const searchOut = runMinified(cwd, "agy_minified_search utf8.min.js '中文锚点' 0 0 0 5").trimEnd()
  const [addr, bytes, snip] = searchOut.split("\t")
  assert.equal(Number(bytes), Buffer.byteLength(snip))
  assert.equal(snip.includes("�"), false)
  assert.ok(snip.includes("中文锚点"))
  const [sCol, eCol] = addr.split(":").map(Number)
  assert.ok(sCol > 2300 && sCol <= 2401 && eCol >= 2404)
  assert.equal(runMinified(cwd, `agy_minified_read utf8.min.js '${addr}'`), snip)
})

test("invalid UTF-8 bytes (utf8=no) do not split valid adjacent UTF-8 or miscount outline bytes", (t) => {
  const raw = Buffer.concat([
    Buffer.from("abc"),
    Buffer.from([0xe9]), // invalid standalone byte
    Buffer.from("中"),
    Buffer.from([0xe4, 0xb8]), // truncated 3-byte prefix
    Buffer.from("xyz".repeat(700)),
  ])
  const cwd = formatFixture(t, { "mixed-latin.txt": raw })
  const outline = runMinified(cwd, "agy_minified_outline mixed-latin.txt").trimEnd().split("\n")
  assert.equal(outline.length, 2)
  assert.equal(outline[0], "1:2000\t2002")
  const totalBytes = outline.reduce((acc, line) => acc + Number(line.split("\t")[1]), 0)
  assert.equal(totalBytes, raw.length)

  const readRes = rawBash(`export LC_ALL=C\n${minified.shell}\nagy_minified_read mixed-latin.txt 1:8`, {
    cwd,
    env: { ...process.env },
  })
  assert.equal(readRes.status, 0)
  assert.deepEqual(
    readRes.stdout,
    Buffer.concat([Buffer.from("abc"), Buffer.from([0xe9]), Buffer.from("中"), Buffer.from([0xe4, 0xb8]), Buffer.from("x")]),
  )
})

test("outline, search and read refuse to emit raw binary files containing NUL bytes", (t) => {
  const cwd = formatFixture(t, {
    "raw.bin": Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x41, 0x42, 0x43]),
  })
  for (const cmd of [
    "agy_minified_outline raw.bin",
    "agy_minified_search raw.bin ABC 0 0 0 5",
    "agy_minified_read raw.bin 1:8",
  ]) {
    const res = runMinifiedRaw(cwd, cmd)
    assert.notEqual(res.status, 0, `expected binary rejection for ${cmd}`)
    assert.equal(res.stdout, "")
  }
})

test("works identically when awk is mawk (POSIX/non-GNU awk check)", (t) => {
  const whichMawk = spawnSync("which", ["mawk"], { encoding: "utf8" })
  if (whichMawk.status !== 0) {
    t.skip("mawk not installed on this machine")
    return
  }
  const cwd = formatFixture(t, {
    "utf8.min.js": ("a中🚀é").repeat(550) + "目标词" + ("b").repeat(200),
  })
  const binDir = fs.mkdtempSync(path.join(cwd, "mawk-bin-"))
  for (const tool of ["bash", "wc"]) {
    fs.symlinkSync(clientBash(cwd, `command -v ${tool}`).trim(), path.join(binDir, tool))
  }
  fs.symlinkSync(whichMawk.stdout.trim(), path.join(binDir, "awk"))
  const env = { PATH: binDir }

  const out = runMinified(cwd, "agy_minified_outline utf8.min.js", env).trimEnd().split("\n")
  assert.equal(out.length, 2)
  assert.ok(out[0].startsWith("1:2000\t"))
  assert.ok(out[1].startsWith("2001:2403\t"))

  const search = runMinified(cwd, "agy_minified_search utf8.min.js '目标词' 0 0 0 5", env).trimEnd()
  const [addr, , snip] = search.split("\t")
  assert.ok(snip.includes("目标词"))
  assert.equal(runMinified(cwd, `agy_minified_read utf8.min.js '${addr}'`, env), snip)
})
