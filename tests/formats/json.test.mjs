import assert from "node:assert/strict"
import { test } from "node:test"
import probe from "../../structured-query/core/probe.mjs"
import json from "../../structured-query/formats/json.mjs"
import text from "../../structured-query/formats/text.mjs"
import { rawBash, clientBash, clientPath, formatFixture } from "./runner.mjs"

const hasJq = rawBash("command -v jq >/dev/null 2>&1").status === 0

function runJson(cwd, cmd, env) {
  return clientBash(cwd, `export LC_ALL=C\n${json.shell}\n${cmd}`, env)
}

function runJsonRaw(cwd, cmd, env) {
  return rawBash(`export LC_ALL=C\n${json.shell}\n${cmd}`, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
  })
}

test("json adapter declares id=json and coexists cleanly with probe and text shell", (t) => {
  assert.equal(json.id, "json")
  const cwd = formatFixture(t, {})
  const check = clientBash(cwd, `export LC_ALL=C\n${probe}\n${text.shell}\n${json.shell}\ncommand -v agy_json_detect agy_json_outline agy_json_search agy_json_read`)
  assert.equal(check, "agy_json_detect\nagy_json_outline\nagy_json_search\nagy_json_read\n")
})

test("agy_json_detect matches JSON targets, rejects non-JSON targets, and declares jq even when jq is missing", (t) => {
  const cwd = formatFixture(t, { "sample.json": '{"a":1}\n' })
  const restrictedEnv = clientPath(cwd, ["bash"])

  assert.equal(runJson(cwd, 'agy_json_detect sample.json json "" 8 1 7 yes 9888', restrictedEnv), "json\tjsonpath\tjq\n")
  assert.equal(runJson(cwd, 'agy_json_detect sample.json json "" - - - na 9888', restrictedEnv), "json\tjsonpath\tjq\n")
  assert.equal(runJson(cwd, 'agy_json_detect min.json json "" 20000 1 20000 yes 9888', restrictedEnv), "json\tjsonpath\tjq\n")
  assert.equal(runJson(cwd, 'agy_json_detect data.txt text application/json 8 1 7 yes 9888', restrictedEnv), "json\tjsonpath\tjq\n")
  assert.equal(runJson(cwd, 'agy_json_detect err.txt text application/problem+json 8 1 7 yes 9888', restrictedEnv), "json\tjsonpath\tjq\n")
  assert.equal(runJson(cwd, 'agy_json_detect raw "" text/json 8 1 7 yes 9888', restrictedEnv), "json\tjsonpath\tjq\n")

  const misses = [
    'agy_json_detect events.jsonl jsonl application/json 10 1 9 yes 9888',
    'agy_json_detect nb.ipynb ipynb application/json 10 1 9 yes 9888',
    'agy_json_detect notes.txt text text/plain 10 1 9 yes 9888',
    'agy_json_detect guide.md markdown "" 10 1 9 yes 9888',
    'agy_json_detect app.js source "" 10 1 9 yes 9888',
    'agy_json_detect bin.json binary application/json 10 - - na 9888',
    'agy_json_detect dir directory "" - - - na 9888',
    'agy_json_detect none missing "" - - - na 9888',
    'agy_json_detect lock unreadable "" - - - na 9888',
  ]
  for (const cmd of misses) {
    const res = runJsonRaw(cwd, cmd, restrictedEnv)
    assert.equal(res.status, 1, `expected exit 1 for: ${cmd}`)
    assert.equal(res.stdout, "", `expected empty stdout for: ${cmd}`)
  }
})

test("agy_json_outline lists top-level, nested parentAddress, arrays, special keys, and empty on leaf/missing", (t) => {
  if (!hasJq) {
    t.skip("jq is not installed on this machine")
    return
  }
  const doc = {
    z_first: 10,
    a: { b: ["x", { inner: true }, "y", "target"] },
    "a.b": { "space key": "ok" },
    emptyObj: {},
    emptyArr: [],
  }
  const cwd = formatFixture(t, {
    "doc.json": JSON.stringify(doc, null, 2),
    "arr.json": JSON.stringify([{ id: 1 }, "two"]),
  })

  assert.equal(
    runJson(cwd, 'agy_json_outline doc.json'),
    [
      "$.z_first\t2\t10",
      `$.a\t${Buffer.byteLength(JSON.stringify(doc.a))}\tobject (1 keys)`,
      `$["a.b"]\t${Buffer.byteLength(JSON.stringify(doc["a.b"]))}\tobject (1 keys)`,
      "$.emptyObj\t2\tobject (0 keys)",
      "$.emptyArr\t2\tarray (0 items)",
    ].join("\n") + "\n",
  )

  assert.equal(
    runJson(cwd, "agy_json_outline doc.json '$.a.b'"),
    [
      '$.a.b[0]\t3\t"x"',
      "$.a.b[1]\t14\tobject (1 keys)",
      '$.a.b[2]\t3\t"y"',
      '$.a.b[3]\t8\t"target"',
    ].join("\n") + "\n",
  )

  assert.equal(
    runJson(cwd, `agy_json_outline doc.json '$["a.b"]'`),
    '$["a.b"]["space key"]\t4\t"ok"\n',
  )

  assert.equal(
    runJson(cwd, "agy_json_outline arr.json"),
    "$[0]\t8\tobject (1 keys)\n$[1]\t5\t\"two\"\n",
  )

  assert.equal(runJson(cwd, "agy_json_outline doc.json '$.a.b[0]'"), "")
  assert.equal(runJson(cwd, "agy_json_outline doc.json '$.missing'"), "")
  assert.equal(runJson(cwd, "agy_json_outline doc.json '$.emptyObj'"), "")
})

test("agy_json_search matches keys and scalar values with regex, ignoreCase, context, and maxMatches", (t) => {
  if (!hasJq) {
    t.skip("jq is not installed on this machine")
    return
  }
  const doc = {
    before: 1,
    secretKey: { host: "192.0.2.1", note: "line1\nline2" },
    after: 2,
    list: ["alpha", "a.b[0]+Needle", "gamma", null, false],
    flag: true,
    longText: "x".repeat(250),
  }
  const cwd = formatFixture(t, { "search.json": JSON.stringify(doc) })

  const secretBytes = Buffer.byteLength(JSON.stringify(doc.secretKey))
  assert.equal(
    runJson(cwd, "agy_json_search search.json secretKey 0 0 0 10"),
    `$.secretKey\t${secretBytes}\t"secretKey": {"host":"192.0.2.1","note":"line1\\nline2"}\n`,
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json line2 0 0 0 10"),
    '$.secretKey.note\t14\t"note": "line1\\nline2"\n',
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json 'A.B[0]+needle' 0 1 0 10"),
    '$.list[1]\t15\t"a.b[0]+Needle"\n',
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json '^gam+a$' 1 0 0 10"),
    '$.list[2]\t7\t"gamma"\n',
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json null 0 0 0 10"),
    "$.list[3]\t4\tnull\n",
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json true 0 0 0 10"),
    '$.flag\t4\t"flag": true\n',
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json secretKey 0 0 1 1"),
    [
      '$.before\t1\t"before": 1',
      `$.secretKey\t${secretBytes}\t"secretKey": {"host":"192.0.2.1","note":"line1\\nline2"}`,
      '$.after\t1\t"after": 2',
    ].join("\n") + "\n",
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json 'a' 0 0 0 1"),
    '$.after\t1\t"after": 2\n',
  )

  assert.equal(
    runJson(cwd, "agy_json_search search.json 'alpha|gamma' 1 0 1 2"),
    [
      '$.list[0]\t7\t"alpha"',
      '$.list[1]\t15\t"a.b[0]+Needle"',
      '$.list[2]\t7\t"gamma"',
      '$.list[3]\t4\tnull',
    ].join("\n") + "\n",
  )

  assert.equal(runJson(cwd, "agy_json_search search.json a 0 0 0 0"), "")
  assert.equal(runJson(cwd, "agy_json_search search.json a 0 0 0 00"), "")

  const longOut = runJson(cwd, "agy_json_search search.json longText 0 0 0 1")
  const [addr, bytes, snippet] = longOut.trimEnd().split("\t")
  assert.equal(addr, "$.longText")
  assert.equal(bytes, "252")
  assert.ok(!snippet.includes("\n"))
  assert.ok(snippet.length <= 200)
  assert.ok(snippet.endsWith("..."))
})

test("agy_json_read extracts subtrees including null values and fails cleanly on missing or invalid paths", (t) => {
  if (!hasJq) {
    t.skip("jq is not installed on this machine")
    return
  }
  const doc = {
    a: { b: [10, 20, 30, { target: "hit" }] },
    "a.b": { 'it"s': 1, "it's": 2, "": "empty-key" },
    nil: null,
  }
  const cwd = formatFixture(t, { "read.json": JSON.stringify(doc) })

  assert.deepEqual(JSON.parse(runJson(cwd, "agy_json_read read.json '$'")), doc)
  assert.deepEqual(JSON.parse(runJson(cwd, "agy_json_read read.json ''")), doc)
  assert.deepEqual(JSON.parse(runJson(cwd, "agy_json_read read.json '$.a.b[3]'")), { target: "hit" })
  assert.equal(runJson(cwd, "agy_json_read read.json '$.a.b[3].target'"), '"hit"\n')
  assert.equal(runJson(cwd, `agy_json_read read.json '$["a.b"]["it\\"s"]'`), "1\n")
  assert.equal(runJson(cwd, `agy_json_read read.json "\\$['a.b']['it\\\\'s']"`), "2\n")
  assert.equal(runJson(cwd, `agy_json_read read.json '$["a.b"][""]'`), '"empty-key"\n')
  assert.equal(runJson(cwd, "agy_json_read read.json '$.nil'"), "null\n")

  for (const bad of ["$.missing", "$.a.b[99]", "$.nil.deep"]) {
    const res = runJsonRaw(cwd, `agy_json_read read.json '${bad}'`)
    assert.notEqual(res.status, 0, `expected non-zero for missing path: ${bad}`)
    assert.match(res.stderr, /address not found/)
  }

  for (const syntaxErr of ["notroot", "$.", "$..a", "$[abc]", "$[-1]"]) {
    const res = runJsonRaw(cwd, `agy_json_read read.json '${syntaxErr}'`)
    assert.notEqual(res.status, 0, `expected non-zero for invalid path: ${syntaxErr}`)
    assert.match(res.stderr, /invalid jsonpath/)
  }
})

test("json adapter handles Chinese and multi-byte UTF-8 safely across outline, search, and read", (t) => {
  if (!hasJq) {
    t.skip("jq is not installed on this machine")
    return
  }
  const longZh = "中文".repeat(120)
  const doc = {
    "配置": {
      "标题": "测试文档 Café",
      "标签": ["甲", "乙"],
      "长文": longZh,
    },
  }
  const cwd = formatFixture(t, { "zh.json": JSON.stringify(doc) })

  const topOutline = runJson(cwd, "agy_json_outline zh.json")
  assert.match(topOutline, /^\$\["配置"\]\t\d+\tobject \(3 keys\)\n$/)

  const nestedOutline = runJson(cwd, `agy_json_outline zh.json '$["配置"]'`)
  const nestedLines = nestedOutline.trimEnd().split("\n")
  assert.equal(nestedLines[0], `$["配置"]["标题"]\t${Buffer.byteLength('"测试文档 Café"')}\t"测试文档 Café"`)
  assert.equal(nestedLines[1], `$["配置"]["标签"]\t${Buffer.byteLength('["甲","乙"]')}\tarray (2 items)`)

  assert.equal(
    runJson(cwd, "agy_json_search zh.json '甲' 0 0 0 10"),
    '$["配置"]["标签"][0]\t5\t"甲"\n',
  )
  assert.equal(
    runJson(cwd, "agy_json_search zh.json 'café' 0 1 0 10"),
    `$["配置"]["标题"]\t${Buffer.byteLength('"测试文档 Café"')}\t"标题": "测试文档 Café"\n`,
  )

  const longSearch = runJson(cwd, "agy_json_search zh.json '长文' 0 0 0 1")
  const [, longBytes, longSnippet] = longSearch.trimEnd().split("\t")
  assert.equal(longBytes, String(Buffer.byteLength(JSON.stringify(longZh))))
  assert.ok(!longSnippet.includes("�"))
  assert.ok(longSnippet.endsWith("..."))

  assert.equal(runJson(cwd, `agy_json_read zh.json '$["配置"]["标题"]'`), '"测试文档 Café"\n')
  assert.equal(runJson(cwd, "agy_json_read zh.json '$.配置.标题'"), '"测试文档 Café"\n')
})
