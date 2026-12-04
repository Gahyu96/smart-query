import assert from "node:assert/strict"
import { test } from "node:test"
import html from "../../structured-query/formats/html.mjs"
import { rawBash, clientBash, clientPath, formatFixture } from "./runner.mjs"

const hasAwk = rawBash("command -v awk >/dev/null 2>&1").status === 0

function runHtml(cwd, cmd, env) {
  return clientBash(cwd, `export LC_ALL=C\n${html.shell}\n${cmd}`, env)
}

function detectOne(cwd, args, env) {
  const out = runHtml(
    cwd,
    `rc=0; line=$(agy_html_detect ${args}) || rc=$?; printf '%d|%s\\n' "$rc" "$line"`,
    env,
  )
  const nl = out.indexOf("|")
  return { rc: Number(out.slice(0, nl)), line: out.slice(nl + 1).replace(/\n$/, "") }
}

test("html detect matches HTML/XHTML inputs and rejects non-HTML or binary hints", (t) => {
  const cwd = formatFixture(t, { "page.html": "<h1>Hi</h1>\n" })

  assert.deepEqual(detectOne(cwd, "'page.html' 'html' 'text/html' 12 1 11 yes 9888"), {
    rc: 0,
    line: "html\tline\tawk",
  })
  assert.deepEqual(detectOne(cwd, "'frag.htm' 'html' 'text/plain' 12 1 11 yes 9888"), {
    rc: 0,
    line: "html\tline\tawk",
  })
  assert.deepEqual(detectOne(cwd, "'page' 'text' 'text/html; charset=utf-8' - - - na -"), {
    rc: 0,
    line: "html\tline\tawk",
  })
  assert.deepEqual(detectOne(cwd, "'PAGE.HTML' 'text' '' 10 1 10 yes 9888"), {
    rc: 0,
    line: "html\tline\tawk",
  })
  assert.deepEqual(detectOne(cwd, "'doc.xml' 'xml' 'application/xhtml+xml' 10 1 10 yes 9888"), {
    rc: 0,
    line: "html\tline\tawk",
  })

  for (const args of [
    "'notes.txt' 'text' 'text/plain' 10 1 10 yes 9888",
    "'feed.xml' 'xml' 'text/xml' 10 1 10 yes 9888",
    "'readme.md' 'markdown' 'text/markdown' 10 1 10 yes 9888",
    "'fake.html' 'binary' 'application/octet-stream' 10 - - na 9888",
    "'elf.html' 'elf' 'application/x-executable' 10 - - na 9888",
    "'gz.html' 'gzip' 'application/gzip' 10 - - na 9888",
    "'dir.html' 'directory' '' - - - na 9888",
    "'missing.html' 'missing' '' - - - na 9888",
    "'data.json' 'json' 'application/json' 10 1 10 yes 9888",
  ]) {
    assert.deepEqual(detectOne(cwd, args), { rc: 1, line: "" }, args)
  }
})

test("html detect declares requiredTools even when awk is missing from PATH", (t) => {
  const cwd = formatFixture(t, { "page.html": "<h1>Test</h1>\n" })
  const env = clientPath(cwd, ["bash"])
  assert.deepEqual(detectOne(cwd, "'page.html' 'html' 'text/html' 14 1 13 yes 9888", env), {
    rc: 0,
    line: "html\tline\tawk",
  })
})

test("html outline handles h1-h6 hierarchy, duplicates and parentAddress", (t) => {
  if (!hasAwk) return t.skip("awk is missing on this machine")
  const doc = [
    "<!doctype html>",
    "<html><head><title>Doc</title>",
    "<style>.x { color: red; }</style>",
    "<script>const s = '<h1>Fake</h1>';</script>",
    "</head><body>",
    "<!-- <h1>Commented</h1> -->",
    "<header>Site Header</header>",
    '<nav aria-label="Main Menu"><a href="/">Home</a> <a href="/docs">Docs</a></nav>',
    "<main>",
    "  <h1>Guide</h1>",
    "  <p>Intro</p>",
    "  <h2>Install</h2>",
    "  <p>Step 1</p>",
    "  <h3>Linux</h3>",
    "  <p>apt install</p>",
    "  <h2>Examples</h2>",
    "  <p>First example</p>",
    "  <h2>Examples</h2>",
    "  <p>Second example</p>",
    "  <section><p>Standalone note</p></section>",
    "  <table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>",
    "</main>",
    "<footer>Copyright 2026</footer>",
    "</body></html>",
    "",
  ].join("\n")

  const cwd = formatFixture(t, { "doc.html": doc })
  const out = runHtml(cwd, "agy_html_outline doc.html")
  const rows = out.trimEnd().split("\n").map((line) => line.split("\t"))

  for (const cols of rows) {
    assert.equal(cols.length, 3, `expected 3 TSV cols in: ${cols.join("|")}`)
    assert.match(cols[1], /^[0-9]+$/)
    assert.ok(Number(cols[1]) > 0)
  }

  const addrs = rows.map((r) => r[0])
  assert.deepEqual(addrs, [
    "h1:Guide",
    "h1:Guide/h2:Install",
    "h1:Guide/h2:Install/h3:Linux",
    "h1:Guide/h2:Examples",
    "h1:Guide/h2:Examples[2]",
  ])
  assert.equal(rows[0][2], "Guide")
  assert.doesNotMatch(out, /Fake|Commented/)

  const guideChildren = runHtml(cwd, "agy_html_outline doc.html 'h1:Guide'")
    .trimEnd()
    .split("\n")
    .map((l) => l.split("\t")[0])
  assert.deepEqual(guideChildren, [
    "h1:Guide/h2:Install",
    "h1:Guide/h2:Examples",
    "h1:Guide/h2:Examples[2]",
  ])

  const installChildren = runHtml(cwd, "agy_html_outline doc.html 'h1:Guide/h2:Install'")
    .trimEnd()
    .split("\n")
    .map((l) => l.split("\t")[0])
  assert.deepEqual(installChildren, ["h1:Guide/h2:Install/h3:Linux"])

  assert.equal(runHtml(cwd, "agy_html_outline doc.html 'missing-section'"), "")

  const rangeChildren = runHtml(cwd, "agy_html_outline doc.html '12:15'")
    .trimEnd()
    .split("\n")
    .map((l) => l.split("\t")[0])
  assert.deepEqual(rangeChildren, ["h1:Guide/h2:Install", "h1:Guide/h2:Install/h3:Linux"])
})

test("html outline returns empty for headingless or empty files while line read still works", (t) => {
  if (!hasAwk) return t.skip("awk is missing on this machine")
  const cwd = formatFixture(t, {
    "divs.html": "<div>First block</div>\n<div>Second block</div>\n",
    "empty.html": "",
  })
  assert.equal(runHtml(cwd, "agy_html_outline divs.html"), "")
  assert.equal(runHtml(cwd, "agy_html_outline empty.html"), "")
  assert.equal(runHtml(cwd, "agy_html_read divs.html '1:2'"), "First block\nSecond block\n")
})

test("html search reports heading paths, snippets, regex, ignoreCase, context and maxMatches", (t) => {
  if (!hasAwk) return t.skip("awk is missing on this machine")
  const doc = [
    "<html><body>",
    "<nav><a href='/'>Home</a></nav>",
    "<script>var hidden = 'NEEDLE inside script';</script>",
    "<!-- needle inside comment -->",
    "<h1>Docs</h1>",
    "<p>Before text</p>",
    "<h2>Install</h2>",
    "<p>Run <strong>v1.2</strong> NEEDLE now</p>",
    "<p>After text</p>",
    "<p>Second v1.2 needle match ($ok &amp; fine)</p>",
    "<p>Third needle ignored</p>",
    "</body></html>",
    "",
  ].join("\n")
  const cwd = formatFixture(t, { "search.html": doc })

  const preHeadingHit = runHtml(cwd, "agy_html_search search.html 'Home' 0 0 0 5")
  assert.equal(preHeadingHit, "2\t4\tHome\n")

  const ctxHit = runHtml(cwd, "agy_html_search search.html 'needle' 0 1 1 1")
  assert.equal(
    ctxHit,
    [
      "h1:Docs/h2:Install\t7\tInstall",
      "h1:Docs/h2:Install\t19\tRun v1.2 NEEDLE now",
      "h1:Docs/h2:Install\t10\tAfter text",
    ].join("\n") + "\n",
  )

  const regexHit = runHtml(cwd, "agy_html_search search.html 'v1\\.2.*needle' 1 1 0 5")
  assert.equal(
    regexHit,
    [
      "h1:Docs/h2:Install\t19\tRun v1.2 NEEDLE now",
      "h1:Docs/h2:Install\t37\tSecond v1.2 needle match ($ok & fine)",
    ].join("\n") + "\n",
  )

  assert.equal(
    runHtml(cwd, "agy_html_search search.html '$ok & fine' 0 0 0 5"),
    "h1:Docs/h2:Install\t37\tSecond v1.2 needle match ($ok & fine)\n",
  )
  assert.equal(runHtml(cwd, "agy_html_search search.html 'v1.2' 0 0 0 0"), "")
  assert.equal(runHtml(cwd, "agy_html_search search.html 'not-present' 0 0 1 5"), "")
})

test("html read extracts heading/line ranges, strips tags and decodes entities", (t) => {
  if (!hasAwk) return t.skip("awk is missing on this machine")
  const doc = [
    "<html><head><style>p { margin: 0; }</style></head><body>",
    "<h1>Main &amp; Co</h1>",
    "<p>Hello <b>world</b> &lt;tag&gt; &quot;q&quot; &apos;ok&apos;</p>",
    "<h2>Table &amp; Code</h2>",
    "<table><tr><th>Name</th><th>Role</th></tr><tr><td>Ada</td><td>Dev</td></tr></table>",
    "<pre>",
    "def f():",
    "    return 1",
    "</pre>",
    "<h2>Empty Check</h2>",
    "<p>End</p>",
    "</body></html>",
    "",
  ].join("\n")
  const cwd = formatFixture(t, {
    "read.html": doc,
    "crlf.html": "<h1>Title\r\n</h1>\r\n<p>Line A</p>\r\n",
    "minified.html": "<html><body><h1>Title</h1><p>Alpha</p><h2>Sub</h2><p>Beta</p></body></html>\n",
  })

  const tableSec = runHtml(cwd, "agy_html_read read.html 'h1:Main & Co/h2:Table & Code'")
  assert.equal(tableSec, "Table & Code\nName\tRole\nAda\tDev\ndef f():\n    return 1\n")

  const bareSec = runHtml(cwd, "agy_html_read read.html 'Main & Co/Table & Code'")
  assert.equal(bareSec, tableSec)

  const lineRange = runHtml(cwd, "agy_html_read read.html '2:3'")
  assert.equal(lineRange, "Main & Co\nHello world <tag> \"q\" 'ok'\n")

  assert.equal(runHtml(cwd, "agy_html_read crlf.html 'h1:Title'"), "Title\nLine A\n")
  assert.equal(runHtml(cwd, "agy_html_read read.html 'h1:Missing'"), "")
  assert.equal(runHtml(cwd, "agy_html_read read.html '0'"), "")

  assert.equal(
    runHtml(cwd, "agy_html_search minified.html 'Beta' 0 0 0 5"),
    "h1:Title/h2:Sub\t4\tBeta\n",
  )
  assert.equal(runHtml(cwd, "agy_html_read minified.html 'h1:Title/h2:Sub'"), "Sub\nBeta\n")
})

test("html adapter handles Chinese UTF-8 titles, slash escaping, entities, multi-line tags and safe truncation", (t) => {
  if (!hasAwk) return t.skip("awk is missing on this machine")
  const longTitle = "中文长标题".repeat(10)
  const doc = [
    "<!doctype html>",
    "<html><body>",
    "<h1",
    '  id="zh-main">中文指南</h1>',
    "<p>请先查看 &#x4E2D;&#25991; 实体与 <em>安装</em> 步骤。</p>",
    "<h2>CI/CD 配置</h2>",
    "<p>流水线需要 <b>凭证</b> 检查。</p>",
    `<h2>${longTitle}</h2>`,
    "<p>末尾内容</p>",
    "</body></html>",
    "",
  ].join("\n")
  const cwd = formatFixture(t, { "zh.html": doc })

  const outline = runHtml(cwd, "agy_html_outline zh.html")
  const rows = outline.trimEnd().split("\n").map((l) => l.split("\t"))
  assert.equal(rows[0][0], "h1:中文指南")
  assert.equal(rows[0][2], "中文指南")
  assert.equal(rows[1][0], "h1:中文指南/h2:CI\\/CD 配置")
  assert.equal(rows[1][2], "CI/CD 配置")

  const longAddr = rows[2][0]
  assert.ok(!longAddr.includes("�"), "truncated UTF-8 address must stay valid UTF-8")
  assert.equal(Buffer.from(longAddr, "utf8").toString("utf8"), longAddr)
  assert.equal(rows[2][2], longTitle)

  const search = runHtml(cwd, "agy_html_search zh.html '凭证' 0 0 0 5")
  const [sAddr, sBytes, sSnip] = search.trimEnd().split("\t")
  assert.equal(sAddr, "h1:中文指南/h2:CI\\/CD 配置")
  assert.equal(sSnip, "流水线需要 凭证 检查。")
  assert.equal(Number(sBytes), Buffer.byteLength(sSnip, "utf8"))

  const readSection = runHtml(cwd, `agy_html_read zh.html '${sAddr}'`)
  assert.equal(readSection, "CI/CD 配置\n流水线需要 凭证 检查。\n")

  const readFirst = runHtml(cwd, "agy_html_read zh.html '1:5'")
  assert.match(readFirst, /请先查看 中文 实体与 安装 步骤。/)

  const readLong = runHtml(cwd, `agy_html_read zh.html '${longAddr}'`)
  assert.equal(readLong, `${longTitle}\n末尾内容\n`)
})
