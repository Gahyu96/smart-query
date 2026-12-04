import assert from "node:assert/strict"
import { test } from "node:test"
import xml from "../../structured-query/formats/xml.mjs"
import { rawBash, clientBash, clientPath, formatFixture } from "./runner.mjs"

const hasXmllint = rawBash("command -v xmllint >/dev/null 2>&1").status === 0

function shellRun(cwd, cmd, env) {
  return clientBash(cwd, `export LC_ALL=C\n${xml.shell}\n${cmd}`, env)
}

test("xml adapter metadata and detect match/non-match rules", (t) => {
  assert.equal(xml.id, "xml")
  const cwd = formatFixture(t, {
    "doc.xml": "<root><item>ok</item></doc>\n",
    "UPPER.XML": "<root/>\n",
    "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10"/></svg>\n',
    "fake.svg": "just plain text, not xml\n",
    "Info.plist": '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Name</key><string>App</string></dict></plist>\n',
    "noheader.plist": '<plist version="1.0"><dict><key>Flag</key><true/></dict></plist>\n',
    "ascii.plist": '{ CFBundleName = "OldOpenStep"; }\n',
    "bom.conf": Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<?xml version="1.0"?>\n<cfg/>')]),
    "notes.txt": "plain text\n",
    "page.html": "<!doctype html><html><body>hi</body></html>\n",
  })

  const expectedAddr = hasXmllint ? "member" : "line"
  const detect = (args) => shellRun(cwd, `agy_xml_detect ${args}`)
  const miss = (args) => shellRun(cwd, `if out=$(agy_xml_detect ${args}); then echo "HIT:$out"; else echo "MISS:$?:\${out}"; fi`)

  assert.equal(detect("doc.xml xml application/xml 29 1 28 yes 9888"), `xml\t${expectedAddr}\txmllint\n`)
  assert.equal(detect("UPPER.XML text text/plain 8 1 7 yes 9888"), `xml\t${expectedAddr}\txmllint\n`)
  assert.equal(detect("icon.svg text image/svg+xml 62 1 61 yes 9888"), `svg\t${expectedAddr}\txmllint\n`)
  assert.equal(detect("icon.svg text '' 62 1 61 yes 9888"), `svg\t${expectedAddr}\txmllint\n`)
  assert.equal(detect("Info.plist text text/xml 198 3 110 yes 9888"), `plist\t${expectedAddr}\txmllint\n`)
  assert.equal(detect("noheader.plist text '' 71 1 70 yes 9888"), `plist\t${expectedAddr}\txmllint\n`)
  assert.equal(detect("bom.conf text '' 31 2 21 yes 9888"), `xml\t${expectedAddr}\txmllint\n`)

  assert.equal(miss("fake.svg text text/plain 24 1 23 yes 9888"), "MISS:1:\n")
  assert.equal(miss("ascii.plist text text/plain 34 1 33 yes 9888"), "MISS:1:\n")
  assert.equal(miss("bplist.plist binary application/octet-stream 64 - - na 9888"), "MISS:1:\n")
  assert.equal(miss("notes.txt text text/plain 11 1 10 yes 9888"), "MISS:1:\n")
  assert.equal(miss("page.html html text/html 44 1 43 yes 9888"), "MISS:1:\n")
  assert.equal(miss("pretend.xml elf application/octet-stream 14 - - na 9888"), "MISS:1:\n")
  assert.equal(miss("dir directory '' - - - na 9888"), "MISS:1:\n")
})

test("detect declares requiredTools=xmllint and degrades addressMode to line when xmllint is missing", (t) => {
  const cwd = formatFixture(t, {
    "sample.xml": "<root>\n  <item>one</item>\n  <item>中文</item>\n</root>\n",
    "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10"/></svg>\n',
    "Info.plist": '<?xml version="1.0"?>\n<plist version="1.0"><dict><key>K</key><string>V</string></dict></plist>\n',
  })
  const env = clientPath(cwd, ["bash", "dd", "awk", "tr"])
  assert.equal(shellRun(cwd, "agy_xml_detect sample.xml xml '' 48 4 20 yes 9888", env), "xml\tline\txmllint\n")
  assert.equal(shellRun(cwd, "agy_xml_detect icon.svg text '' 62 1 61 yes 9888", env), "svg\tline\txmllint\n")
  assert.equal(shellRun(cwd, "agy_xml_detect Info.plist text '' 96 2 74 yes 9888", env), "plist\tline\txmllint\n")

  // Direct shell functions also degrade gracefully to line addressing when xmllint is missing.
  assert.equal(
    shellRun(cwd, "agy_xml_outline sample.xml", env),
    "1\t6\t<root>\n2\t18\t<item>one</item>\n3\t21\t<item>中文</item>\n4\t7\t</root>\n",
  )
  assert.equal(shellRun(cwd, "agy_xml_outline sample.xml /root", env), "")
  assert.equal(
    shellRun(cwd, "agy_xml_search sample.xml 中文 0 0 1 1", env),
    "2\t18\t  <item>one</item>\n3\t21\t  <item>中文</item>\n4\t7\t</root>\n",
  )
  assert.equal(shellRun(cwd, "agy_xml_read sample.xml 2:3", env), "  <item>one</item>\n  <item>中文</item>\n")
})

test("xml outline (including parentAddress), search, and read with xmllint", (t) => {
  if (!hasXmllint) {
    t.skip("xmllint not installed on host")
    return
  }
  const cwd = formatFixture(t, {
    "catalog.xml": [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<catalog ver="1">',
      "  <!-- <fake>ignored</fake> -->",
      '  <meta><title>Guide &amp; Spec</title></meta>',
      '  <item id="1">alpha</item>',
      '  <item id="2">line1\n    line2 &lt;ok&gt;</item>',
      '  <item id="3"><![CDATA[<raw> & needle]]></item>',
      "  <empty flag=\"yes\"/>",
      "</catalog>",
      "",
    ].join("\n"),
    "leaf.xml": "<note>only-root</note>\n",
  })

  // Outline root children by default, "/" for root itself, and nested parentAddress.
  const topOutline = shellRun(cwd, "agy_xml_outline catalog.xml")
  const topRows = topOutline.trim().split("\n").map((l) => l.split("\t"))
  assert.deepEqual(
    topRows.map((r) => r[0]),
    ["/catalog/meta", "/catalog/item[1]", "/catalog/item[2]", "/catalog/item[3]", "/catalog/empty"],
  )
  for (const r of topRows) {
    assert.ok(Number(r[1]) > 0, `expected positive byte length for ${r[0]}`)
  }
  assert.equal(topRows[1][2], 'id="1" alpha')
  assert.equal(topRows[3][2], 'id="3" <raw> & needle')
  assert.equal(topRows[4][2], 'flag="yes"')

  const rootOutline = shellRun(cwd, "agy_xml_outline catalog.xml /")
  assert.match(rootOutline, /^\/catalog\t\d+\tver="1"\n$/)
  assert.equal(shellRun(cwd, "agy_xml_outline catalog.xml /catalog"), topOutline)
  assert.equal(shellRun(cwd, "agy_xml_outline catalog.xml /catalog/meta"), "/catalog/meta/title\t31\tGuide & Spec\n")
  assert.equal(shellRun(cwd, "agy_xml_outline catalog.xml /catalog/item[1]"), "")
  assert.equal(shellRun(cwd, "agy_xml_outline catalog.xml /catalog/missing"), "")
  assert.equal(shellRun(cwd, "agy_xml_outline leaf.xml"), "/note\t22\tonly-root\n")

  // Search: literal, regex, ignoreCase, context, maxMatches, no newlines in snippet.
  const s1 = shellRun(cwd, "agy_xml_search catalog.xml NEEDLE 0 1 1 1")
  const s1Rows = s1.trim().split("\n").map((l) => l.split("\t"))
  assert.deepEqual(
    s1Rows.map((r) => r[0]),
    ["/catalog/item[2]", "/catalog/item[3]", "/catalog/empty"],
  )
  assert.equal(s1Rows[0][2], 'id="2" line1 line2 <ok>')
  assert.ok(!s1Rows[0][2].includes("\n"))
  assert.equal(s1Rows[1][2], 'id="3" <raw> & needle')

  const sRe = shellRun(cwd, "agy_xml_search catalog.xml 'line[0-9]' 1 0 0 5")
  assert.match(sRe, /^\/catalog\/item\[2\]\t\d+\tid="2" line1 line2 <ok>\n$/)

  const sAttr = shellRun(cwd, "agy_xml_search catalog.xml 'flag=\"yes\"' 0 0 0 1")
  assert.match(sAttr, /^\/catalog\/empty\t\d+\t<empty flag="yes">\n$/)

  assert.equal(shellRun(cwd, "agy_xml_search catalog.xml alpha 0 0 0 0"), "")

  // Read: element text (entities & CDATA decoded), container XML, self-closing attrs, @attr, missing node.
  assert.equal(shellRun(cwd, "agy_xml_read catalog.xml /catalog/meta/title"), "Guide & Spec\n")
  assert.equal(shellRun(cwd, "agy_xml_read catalog.xml /catalog/item[2]"), "line1\n    line2 <ok>\n")
  assert.equal(shellRun(cwd, "agy_xml_read catalog.xml /catalog/item[3]"), "<raw> & needle\n")
  assert.equal(shellRun(cwd, "agy_xml_read catalog.xml /catalog/meta"), "<meta><title>Guide &amp; Spec</title></meta>\n")
  assert.equal(shellRun(cwd, "agy_xml_read catalog.xml /catalog/empty"), '<empty flag="yes"/>\n')
  assert.equal(shellRun(cwd, "agy_xml_read catalog.xml /catalog/item[2]/@id"), "2\n")
  assert.equal(shellRun(cwd, 'if out=$(agy_xml_read catalog.xml /catalog/item[99]); then echo "HIT:$out"; else echo "MISS:$?:$out"; fi'), "MISS:1:\n")
})

test("xml adapter handles SVG namespaces, XML plist DOCTYPE, and Chinese/UTF-8 paths and truncation", (t) => {
  if (!hasXmllint) {
    t.skip("xmllint not installed on host")
    return
  }
  const longZh = "中".repeat(40)
  const cwd = formatFixture(t, {
    "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g id="图层1"><rect width="10"/><rect width="20"/></g><text>图标</text></svg>\n',
    "Info.plist": [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0"><dict><key>CFBundleName</key><string>测试应用</string><key>Desc</key><string>' + longZh + "</string></dict></plist>",
      "",
    ].join("\n"),
    "zh.xml": "<配置><项目>甲</项目><项目>乙丙丁</项目></配置>\n",
    "文件.xml": '<配置><其他/><项目/><项目 属性="值">选中</项目></配置>\n',
    "latin1.xml": Buffer.concat([
      Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?>\n<doc><item>caf'),
      Buffer.from([0xe9]),
      Buffer.from("</item></doc>\n"),
    ]),
  })

  assert.equal(
    shellRun(cwd, "agy_xml_outline icon.svg /svg/g"),
    "/svg/g/rect[1]\t18\twidth=\"10\"\n/svg/g/rect[2]\t18\twidth=\"20\"\n",
  )
  assert.equal(shellRun(cwd, "agy_xml_read icon.svg /svg/text"), "图标\n")
  assert.equal(shellRun(cwd, "agy_xml_read icon.svg /svg/g/rect[2]"), '<rect width="20"/>\n')

  const plistOutline = shellRun(cwd, "agy_xml_outline Info.plist /plist/dict")
  const plistLines = plistOutline.trim().split("\n")
  assert.equal(plistLines.length, 4)
  assert.equal(plistLines[1], "/plist/dict/string[1]\t29\t测试应用")
  // Title truncated cleanly at UTF-8 character boundary without replacement char.
  assert.ok(!plistLines[3].includes("�"))
  assert.ok(plistLines[3].endsWith("..."))
  assert.equal(shellRun(cwd, "agy_xml_read Info.plist /plist/dict/string[1]"), "测试应用\n")

  assert.equal(shellRun(cwd, "agy_xml_outline zh.xml"), "/配置/项目[1]\t20\t甲\n/配置/项目[2]\t26\t乙丙丁\n")
  assert.equal(shellRun(cwd, "agy_xml_search zh.xml 乙丙丁 0 0 0 1"), "/配置/项目[2]\t26\t乙丙丁\n")
  assert.equal(shellRun(cwd, "agy_xml_read zh.xml /配置/项目[2]"), "乙丙丁\n")
  const asciiArgv = `xmllint() { local arg; for arg; do [[ $arg != *[!\\ -~]* ]] || return 2; done; command xmllint "$@"; }\n`
  assert.equal(shellRun(cwd, asciiArgv + "agy_xml_read 文件.xml /配置/项目[2]"), "选中\n")
  assert.equal(shellRun(cwd, asciiArgv + "agy_xml_read 文件.xml /配置/项目[2]/@属性"), "值\n")
  assert.equal(shellRun(cwd, "agy_xml_read latin1.xml /doc/item"), "café\n")
})
