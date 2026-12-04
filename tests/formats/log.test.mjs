import assert from "node:assert/strict"
import { test } from "node:test"
import log from "../../structured-query/formats/log.mjs"
import { rawBash, clientBash, clientPath, formatFixture } from "./runner.mjs"

const hasTool = (name) => rawBash(`command -v ${name}`, { encoding: "utf8" }).status === 0

test("log adapter export contract and detect hits/misses across common formats", (t) => {
  assert.equal(log.id, "log")
  assert.equal(typeof log.shell, "string")

  const cwd = formatFixture(t, {
    "app.log": "plain message without timestamp\nanother line\n",
    "empty.log": "",
    "latin.log": Buffer.from([0x32, 0x30, 0x32, 0x36, 0x2d, 0x31, 0x32, 0x2d, 0x30, 0x33, 0x20, 0x31, 0x30, 0x3a, 0x30, 0x30, 0x3a, 0x30, 0x30, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x0a]),
    "iso.txt": "2026-12-03T10:00:00.123Z INFO boot\n2026-12-03 10:00:01,456 WARN retry\n",
    "syslog.out": "Dec  3 09:05:01 host sshd[12]: Accepted\n<34>Dec 03 09:05:02 host app: ok\n",
    "access.txt": '192.0.2.1 - alice [03/Dec/2026:21:24:31 +0800] "GET / HTTP/1.1" 200 12\n192.0.2.2 - - [03/Dec/2026:21:25:00 +0800] "POST /api" 201 4\n',
    "logfmt.txt": 'time="2026-12-03T21:24:31Z" level=info msg="ok"\nts=2026-12-03T21:24:32Z level=warn msg="retry"\n',
    "notes.txt": "café\nlast\n",
    "prose.txt": "See the report from 2026-12-03 10:00:00 for context.\nAnd also check 2026-12-03 11:00:00 later.\n",
    "header-note.txt": "2026-12-03 10:00:00 Meeting notes\n- topic A\n- topic B\n",
    "schedule.txt": "09:00:00 Breakfast\n12:30:00 Lunch\n",
  })

  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${log.shell}\n${cmd}`)
  const detectStatus = (args) =>
    run(`if out=$(agy_log_detect ${args}); then printf '0\\t%s\\n' "$out"; else printf '%d\\t%s' "$?" "$out"; fi`)

  assert.equal(detectStatus("app.log log text/plain 42 2 30 yes 9888"), "0\tlog\tline\tawk,grep\n")
  assert.equal(detectStatus("empty.log log inode/x-empty 0 0 0 yes 9888"), "0\tlog\tline\tawk,grep\n")
  assert.equal(detectStatus("latin.log log text/plain 25 1 24 no 9888"), "0\tlog\tline\tawk,grep\n")
  assert.equal(detectStatus("missing.log log '' - - - na -"), "0\tlog\tline\tawk,grep\n")
  assert.equal(run("agy_log_detect app.log log text/plain 42 2 30 yes 9888"), "log\tline\tawk,grep\n")

  for (const name of ["iso.txt", "syslog.out", "access.txt", "logfmt.txt"]) {
    assert.equal(detectStatus(`${name} text text/plain 100 2 80 yes 9888`), "0\tlog\tline\tawk,grep\n", name)
  }

  // Misses: plain text, prose, schedule, non-log formats, and over-budget single line
  assert.equal(detectStatus("notes.txt text text/plain 10 2 5 yes 9888"), "1\t")
  assert.equal(detectStatus("prose.txt text text/plain 100 2 60 yes 9888"), "1\t")
  assert.equal(detectStatus("header-note.txt text text/plain 60 3 35 yes 9888"), "1\t")
  assert.equal(detectStatus("schedule.txt text text/plain 40 2 20 yes 9888"), "1\t")
  assert.equal(detectStatus("app.log binary application/octet-stream 100 - - na 9888"), "1\t")
  assert.equal(detectStatus("app.log json application/json 100 2 50 yes 9888"), "1\t")
  assert.equal(detectStatus("app.log jsonl application/x-ndjson 100 2 50 yes 9888"), "1\t")
  assert.equal(detectStatus("app.log source text/x-python 100 2 50 yes 9888"), "1\t")
  assert.equal(detectStatus("app.log markdown text/markdown 100 2 50 yes 9888"), "1\t")
  assert.equal(detectStatus("app.log log text/plain 12000 1 12000 yes 9888"), "1\t")
})

test("detect still declares requiredTools when awk and grep are missing", (t) => {
  const cwd = formatFixture(t, {
    "service.log": "2026-12-03 10:00:00 INFO up\n",
    "events.txt": "2026-12-03 10:00:00 INFO one\n2026-12-03 10:00:01 INFO two\n",
    "plain.txt": "hello\nworld\n",
  })
  const env = clientPath(cwd, ["bash"])
  const runRestricted = (cmd) => clientBash(cwd, `export LC_ALL=C\n${log.shell}\n${cmd}`, env)

  assert.equal(
    runRestricted("agy_log_detect service.log log text/plain 26 1 25 yes 9888"),
    "log\tline\tawk,grep\n",
  )
  assert.equal(
    runRestricted("agy_log_detect events.txt text text/plain 56 2 28 yes 9888"),
    "log\tline\tawk,grep\n",
  )
  assert.equal(
    runRestricted("if agy_log_detect plain.txt text text/plain 12 2 5 yes 9888; then echo HIT; else echo MISS; fi"),
    "MISS\n",
  )
})

test("outline splits into fixed line blocks with first-line timestamp titles and handles parentAddress", (t) => {
  if (!hasTool("awk")) {
    t.skip("awk is missing on this host")
    return
  }

  const fixedLines = Array.from({ length: 120 }, (_, i) => `plain line ${i + 1}`).join("\n") + "\n"
  const manyMinutes = Array.from({ length: 180 }, (_, i) => {
    const h = String(Math.floor(i / 60)).padStart(2, "0")
    const m = String(i % 60).padStart(2, "0")
    return `2026-12-03 ${h}:${m}:00 INFO tick ${i + 1}`
  }).join("\n") + "\n"

  const appBody = [
    "# preamble",
    "2026-12-03 10:00:01 INFO start",
    "2026-12-03 10:00:45 ERROR boom",
    "  stack line 1",
    "2026-12-03 10:01:02 INFO recovered",
  ].join("\n")
  const cwd = formatFixture(t, {
    "app.log": `${appBody}\n`,
    "syslog.log": "Dec  3 09:05:01 h a: 1\nDec  3 09:06:01 h a: 2\n",
    "clf.log": '192.0.2.1 - - [03/Dec/2026:21:24:31 +0800] "GET /"\n192.0.2.1 - - [03/Dec/2026:21:25:01 +0800] "GET /b"\n',
    "fixed.log": fixedLines,
    "many.log": manyMinutes,
    "empty.log": "",
  })

  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${log.shell}\n${cmd}`)

  assert.equal(run("agy_log_outline app.log"), `1:5\t${Buffer.byteLength(appBody)}\n`)

  // parentAddress is not recursively split -> empty output, exit 0
  assert.equal(run("agy_log_outline app.log 2:4"), "")
  assert.equal(run("agy_log_outline empty.log"), "")

  assert.equal(run("agy_log_outline syslog.log"), "1:2\t45\tDec  3 09:05:01\n")
  assert.equal(
    run("agy_log_outline clf.log"),
    `1:2\t${Buffer.byteLength('192.0.2.1 - - [03/Dec/2026:21:24:31 +0800] "GET /"\n192.0.2.1 - - [03/Dec/2026:21:25:01 +0800] "GET /b"')}\t03/Dec/2026:21:24:31 +0800\n`,
  )

  // Timestamp-less file splits every 50 lines without title column
  const fixedOut = run("agy_log_outline fixed.log").trimEnd().split("\n")
  assert.deepEqual(
    fixedOut.map((line) => line.split("\t")[0]),
    ["1:50", "51:100", "101:120"],
  )
  assert.ok(fixedOut.every((line) => line.split("\t").length === 2))

  // Fixed 50-line blocks with first-line timestamp titles
  const manyOut = run("agy_log_outline many.log").trimEnd().split("\n")
  assert.deepEqual(
    manyOut.map((line) => [line.split("\t")[0], line.split("\t")[2]]),
    [
      ["1:50", "2026-12-03 00:00:00"],
      ["51:100", "2026-12-03 00:50:00"],
      ["101:150", "2026-12-03 01:40:00"],
      ["151:180", "2026-12-03 02:30:00"],
    ],
  )
})

test("search and read support regex/case/context/maxMatches and UTF-8 Chinese logs", (t) => {
  if (!hasTool("awk") || !hasTool("grep")) {
    t.skip("awk or grep is missing on this host")
    return
  }

  const line1 = "2026-12-03 10:00:01 INFO 服务启动成功"
  const line2 = "2026-12-03 10:00:02 ERROR -timeout 数据库连接失败"
  const line3 = "  详情: 主库超时"
  const line4 = "2026-12-03 10:01:05 WARN 重试连接数据库"

  const cwd = formatFixture(t, {
    "zh.log": [line1, line2, line3, line4].join("\n") + "\n",
    "win.log": "2026-12-03 10:00:01 INFO ok\r\n2026-12-03 10:01:01 WARN 慢查询\r\n",
  })

  const run = (cmd) => clientBash(cwd, `export LC_ALL=C\n${log.shell}\n${cmd}`)
  const runNativeLocale = (cmd) => clientBash(cwd, `${log.shell}\n${cmd}`)

  const zhBytes = Buffer.byteLength([line1, line2, line3, line4].join("\n"))
  const line4Bytes = Buffer.byteLength(line4)
  assert.equal(run("agy_log_outline zh.log"), `1:4\t${zhBytes}\t2026-12-03 10:00:01\n`)
  assert.equal(runNativeLocale("agy_log_outline zh.log"), run("agy_log_outline zh.log"))

  // Fixed string, case-insensitive, context=1, maxMatches=1
  assert.equal(
    run("agy_log_search zh.log error 0 1 1 1"),
    [
      `1\t${Buffer.byteLength(line1)}\t${line1}`,
      `2\t${Buffer.byteLength(line2)}\t${line2}`,
      `3\t${Buffer.byteLength(line3)}\t${line3}`,
      "",
    ].join("\n"),
  )

  // Pattern starting with '-' and Chinese regex match
  assert.equal(
    run("agy_log_search zh.log '-timeout' 0 0 0 5"),
    `2\t${Buffer.byteLength(line2)}\t${line2}\n`,
  )
  assert.equal(
    run("agy_log_search zh.log 'warn.*数据库' 1 1 0 5"),
    `4\t${line4Bytes}\t${line4}\n`,
  )
  assert.equal(run("agy_log_search zh.log nonexistent 0 0 0 5"), "")
  assert.equal(
    run("agy_log_outline win.log"),
    `1:2\t${Buffer.byteLength("2026-12-03 10:00:01 INFO ok\r\n2026-12-03 10:01:01 WARN 慢查询\r")}\t2026-12-03 10:00:01\n`,
  )

  assert.equal(run("agy_log_read win.log 2"), "2026-12-03 10:01:01 WARN 慢查询\r\n")

  // Read single line, range, open range, past EOF, and invalid addresses
  assert.equal(run("agy_log_read zh.log 2"), `${line2}\n`)
  assert.equal(run("agy_log_read zh.log 1:3"), `${line1}\n${line2}\n${line3}\n`)
  assert.equal(run("agy_log_read zh.log 4:"), `${line4}\n`)
  assert.equal(run("agy_log_read zh.log :1"), `${line1}\n`)
  assert.equal(run("agy_log_read zh.log 99:100"), "")
  for (const bad of ["''", "0", "abc", "4:2"]) {
    assert.equal(run(`if agy_log_read zh.log ${bad}; then echo OK; else echo ERR; fi`), "ERR\n")
  }
})
