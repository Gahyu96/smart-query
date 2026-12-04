import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { test } from "node:test"
import jsonl from "../../structured-query/formats/jsonl.mjs"
import { rawBash, clientBash, clientPath, formatFixture } from "./runner.mjs"

const hasJq = spawnSync("jq", ["--version"], { encoding: "utf8" }).status === 0

function runDetect(cwd, args, env) {
  return rawBash(`export LC_ALL=C\n${jsonl.shell}\nagy_jsonl_detect ${args}`, {
    cwd,
    encoding: "utf8",
    env: env ? { ...process.env, ...env } : process.env,
  })
}

test("jsonl adapter id and detect match/mismatch contract", (t) => {
  assert.equal(jsonl.id, "jsonl")
  const cwd = formatFixture(t, {
    "events.jsonl": '{"a":1}\n',
    "stream.ndjson": '{"a":1}\n',
    "UPPER.JSONL": '{"a":1}\n',
    "single.json": '{"a":1}\n',
    "notes.txt": '{"a":1}\n',
    "app.log": '{"a":1}\n',
  })

  for (const args of [
    "events.jsonl jsonl '' 8 1 7 yes 9888",
    "stream.ndjson jsonl application/x-ndjson 8 1 7 yes 9888",
    "stream.ndjson text application/x-ndjson 8 1 7 yes 9888",
    "stream.ndjson '' application/jsonl 8 1 7 yes 9888",
    "UPPER.JSONL text text/plain 8 1 7 yes 9888",
  ]) {
    const res = runDetect(cwd, args)
    assert.equal(res.status, 0, args)
    assert.equal(res.stderr, "", args)
    assert.equal(res.stdout, "jsonl\tjsonpath\tjq\n", args)
  }

  for (const args of [
    "single.json json application/json 8 1 7 yes 9888",
    "notes.txt text text/plain 8 1 7 yes 9888",
    "app.log log text/plain 8 1 7 yes 9888",
    "events.jsonl binary '' - - - na 9888",
    "events.jsonl gzip application/gzip 8 - - na 9888",
    "dir directory '' - - - na 9888",
    "missing.jsonl missing '' - - - na 9888",
  ]) {
    const res = runDetect(cwd, args)
    assert.equal(res.status, 1, args)
    assert.equal(res.stdout, "", args)
    assert.equal(res.stderr, "", args)
  }
})

test("detect still declares jq in requiredTools when jq is absent from PATH", (t) => {
  const cwd = formatFixture(t, { "events.jsonl": '{"secret":1}\n' })
  const env = clientPath(cwd, ["bash", "awk", "tr"])
  const probeJq = rawBash("command -v jq", { cwd, encoding: "utf8", env })
  assert.notEqual(probeJq.status, 0)

  const res = runDetect(cwd, "events.jsonl jsonl application/x-ndjson 13 1 12 yes 9888", env)
  assert.equal(res.status, 0)
  assert.equal(res.stderr, "")
  assert.equal(res.stdout, "jsonl\tjsonpath\tjq\n")
})

test("jsonl outline reports byte lengths by line and top-level/nested keys via parentAddress", (t) => {
  const line1 = '{"id":1,"msg":"你好"}'
  const line2 = '{"ts":2,"msg":"Café","meta":{"ok":true,"tags":["a","中文"]},"a.b":"v","中文键":9}'
  const line4 = '{"end":true}'
  const cwd = formatFixture(t, {
    "events.jsonl": `${line1}\n${line2}\n\n${line4}`,
  })
  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${jsonl.shell}\n${cmd}`)

  const expectedTop = [
    `1\t${Buffer.byteLength(line1)}`,
    `2\t${Buffer.byteLength(line2)}`,
    "3\t0",
    `4\t${Buffer.byteLength(line4)}`,
  ].join("\n") + "\n"
  assert.equal(run("agy_jsonl_outline events.jsonl"), expectedTop)

  if (!hasJq) {
    t.skip("jq is not installed on host")
    return
  }

  assert.equal(
    run("agy_jsonl_outline events.jsonl 2"),
    [
      "2:$.ts\t1\tts",
      `2:$.msg\t${Buffer.byteLength('"Café"')}\tmsg`,
      `2:$.meta\t${Buffer.byteLength('{"ok":true,"tags":["a","中文"]}')}\tmeta`,
      '2:$["a.b"]\t3\ta.b',
      '2:$["中文键"]\t1\t中文键',
    ].join("\n") + "\n",
  )

  assert.equal(
    run("agy_jsonl_outline events.jsonl 2:$.meta"),
    [
      "2:$.meta.ok\t4\tok",
      `2:$.meta.tags\t${Buffer.byteLength('["a","中文"]')}\ttags`,
    ].join("\n") + "\n",
  )

  assert.equal(
    run("agy_jsonl_outline events.jsonl 2:$.meta.tags"),
    [
      "2:$.meta.tags[0]\t3\t[0]",
      `2:$.meta.tags[1]\t${Buffer.byteLength('"中文"')}\t[1]`,
    ].join("\n") + "\n",
  )

  assert.equal(run("agy_jsonl_outline events.jsonl 2:$.msg"), "")
  assert.equal(run("agy_jsonl_outline events.jsonl 3"), "")
  assert.equal(run("agy_jsonl_outline events.jsonl 99"), "")
})

test("jsonl search returns line:jsonpath, UTF-8 bytes, single-line snippets, context and maxMatches", (t) => {
  if (!hasJq) {
    t.skip("jq is not installed on host")
    return
  }
  const lines = [
    '{"step":"init","msg":"准备就绪"}',
    '{"step":"run","msg":"a.b needle\\n第二行","meta":{"状态":"告警：连接超时"},"a.b":42,"nullVal":null}',
    '{"step":"after","msg":"axb"}',
    'raw_error_line needle',
    '{"step":"tail","msg":"NEEDLE_TWO"}',
  ]
  const cwd = formatFixture(t, { "logs.ndjson": `${lines.join("\n")}\n` })
  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${jsonl.shell}\n${cmd}`)

  // Case-insensitive literal search with context=1 and maxMatches=1
  const outCtx = run("agy_jsonl_search logs.ndjson NEEDLE 0 1 1 1")
  assert.equal(
    outCtx,
    [
      `1\t${Buffer.byteLength(lines[0])}\t${lines[0]}`,
      `2:$.msg\t${Buffer.byteLength('"a.b needle\\n第二行"')}\t"a.b needle\\n第二行"`,
      `3\t${Buffer.byteLength(lines[2])}\t${lines[2]}`,
    ].join("\n") + "\n",
  )

  // Literal dot does not act as regex wildcard (matches a.b key and value, not axb)
  assert.equal(
    run("agy_jsonl_search logs.ndjson 'a.b' 0 0 0 10"),
    [
      `2:$.msg\t${Buffer.byteLength('"a.b needle\\n第二行"')}\t"a.b needle\\n第二行"`,
      '2:$["a.b"]\t2\t42',
    ].join("\n") + "\n",
  )

  // Regex + UTF-8 Chinese search across key and value
  assert.equal(
    run("agy_jsonl_search logs.ndjson '告警.*超时|状态' 1 0 0 10"),
    `2:$.meta["状态"]\t${Buffer.byteLength('"告警：连接超时"')}\t"告警：连接超时"\n`,
  )

  // Match scalar null and invalid JSON line fallback without crashing
  assert.equal(run("agy_jsonl_search logs.ndjson null 0 0 0 10"), "2:$.nullVal\t4\tnull\n")
  assert.equal(
    run("agy_jsonl_search logs.ndjson raw_error 0 0 0 10"),
    `4\t${Buffer.byteLength(lines[3])}\t${lines[3]}\n`,
  )

  // Regex across lines + ignoreCase hitting multiple matches up to maxMatches
  assert.equal(
    run("agy_jsonl_search logs.ndjson 'needle(_two)?' 1 1 0 3"),
    [
      `2:$.msg\t${Buffer.byteLength('"a.b needle\\n第二行"')}\t"a.b needle\\n第二行"`,
      `4\t${Buffer.byteLength(lines[3])}\t${lines[3]}`,
      '5:$.msg\t12\t"NEEDLE_TWO"',
    ].join("\n") + "\n",
  )

  // Verify every emitted snippet has zero newlines and valid 3-column TSV
  for (const row of outCtx.trimEnd().split("\n")) {
    const cols = row.split("\t")
    assert.equal(cols.length, 3)
    assert.doesNotMatch(cols[2], /[\r\n]/)
  }
})

test("jsonl read extracts lines, ranges, nested subtrees, UTF-8 values and special keys", (t) => {
  const line1 = '{"id":1,"msg":"你好世界"}'
  const line2 = '{"msg":"café","meta":{"ok":true,"tags":["x","中文标签"]},"a.b":"val","中文键":123,"empty":"","deleted":null}'
  const cwd = formatFixture(t, { "data.jsonl": `${line1}\n${line2}\n` })
  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${jsonl.shell}\n${cmd}`)

  assert.equal(run("agy_jsonl_read data.jsonl 1"), `${line1}\n`)
  assert.equal(run("agy_jsonl_read data.jsonl 1:2"), `${line1}\n${line2}\n`)

  if (!hasJq) {
    t.skip("jq is not installed on host")
    return
  }

  assert.equal(run("agy_jsonl_read data.jsonl 1:$.msg"), '"你好世界"\n')
  assert.equal(run("agy_jsonl_read data.jsonl 2:$.meta.tags[1]"), '"中文标签"\n')
  assert.deepEqual(JSON.parse(run("agy_jsonl_read data.jsonl 2:$.meta")), {
    ok: true,
    tags: ["x", "中文标签"],
  })
  assert.equal(run(`agy_jsonl_read data.jsonl '2:$["a.b"]'`), '"val"\n')
  assert.equal(run(`agy_jsonl_read data.jsonl '2:$['\\''中文键'\\'']'`), "123\n")
  assert.equal(run("agy_jsonl_read data.jsonl 2:$.empty"), '""\n')
  assert.equal(run("agy_jsonl_read data.jsonl 2:$.deleted"), "null\n")
  assert.equal(run("agy_jsonl_read data.jsonl 2:$.missing"), "")
  assert.equal(run("agy_jsonl_read data.jsonl 99:$.msg"), "")
})

test("jsonl handles empty files, space-containing names, scalar lines, no-match and bad regex", (t) => {
  const cwd = formatFixture(t, {
    "empty.jsonl": "",
    "my events.jsonl": '"孤立字符串"\n42\n',
  })
  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${jsonl.shell}\n${cmd}`)

  assert.equal(run("agy_jsonl_outline empty.jsonl"), "")
  assert.equal(run("agy_jsonl_read empty.jsonl 1"), "")
  assert.equal(run('agy_jsonl_outline "my events.jsonl"'), `1\t${Buffer.byteLength('"孤立字符串"')}\n2\t2\n`)

  if (!hasJq) {
    t.skip("jq is not installed on host")
    return
  }

  assert.equal(run("agy_jsonl_search empty.jsonl anything 0 0 0 10"), "")
  assert.equal(run('agy_jsonl_search "my events.jsonl" 孤立 0 0 0 10'), `1:$\t${Buffer.byteLength('"孤立字符串"')}\t"孤立字符串"\n`)
  assert.equal(run('agy_jsonl_search "my events.jsonl" not_present 0 0 1 10'), "")
  assert.equal(run('agy_jsonl_search "my events.jsonl" "[unclosed" 1 0 0 10'), "")
  assert.equal(run('agy_jsonl_read "my events.jsonl" "1:$"'), '"孤立字符串"\n')
  assert.equal(run('agy_jsonl_read "my events.jsonl" "2:$"'), "42\n")
})
