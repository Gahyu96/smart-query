import assert from "node:assert/strict"
import { test } from "node:test"
import csv from "../../structured-query/formats/csv.mjs"
import { rawBash, clientBash, clientPath, formatFixture } from "./runner.mjs"

const hasAwk = rawBash("command -v awk", { encoding: "utf8" }).status === 0

function runCsv(cwd, cmd, env) {
  return clientBash(cwd, `export LC_ALL=C\n${csv.shell}\n${cmd}`, env)
}

test("csv adapter detect matches csv/tsv hints, extensions, mimes and rejects non-csv", (t) => {
  const cwd = formatFixture(t, {})
  const hits = runCsv(cwd, [
    "agy_csv_detect data.csv csv text/csv 120 4 40 yes 9888",
    "agy_csv_detect data.tsv tsv text/tab-separated-values 120 4 40 yes 9888",
    "agy_csv_detect UPPER.CSV text text/plain 120 4 40 yes 9888",
    "agy_csv_detect UPPER.TSV text text/plain 120 4 40 yes 9888",
    "agy_csv_detect data.dat text text/csv 120 4 40 yes 9888",
    "agy_csv_detect data.dat text text/tab-separated-values 120 4 40 yes 9888",
    "agy_csv_detect empty.csv csv '' 0 0 0 yes 9888",
    "agy_csv_detect latin.csv csv '' 30 2 18 no 9888",
  ].join("\n"))
  assert.equal(hits, [
    "csv\tcol\tawk",
    "tsv\tcol\tawk",
    "csv\tcol\tawk",
    "tsv\tcol\tawk",
    "csv\tcol\tawk",
    "tsv\tcol\tawk",
    "csv\tcol\tawk",
    "csv\tcol\tawk",
  ].join("\n") + "\n")

  const misses = runCsv(cwd, [
    "for spec in \\",
    "  'notes.txt text text/plain 100 5 30 yes' \\",
    "  'a.json json application/json 100 5 30 yes' \\",
    "  'readme.md markdown text/markdown 100 5 30 yes' \\",
    "  'main.py source text/plain 100 5 30 yes' \\",
    "  'bad.csv binary application/octet-stream 100 - - na' \\",
    "  'elf.csv elf application/octet-stream 100 - - na' \\",
    "  'dir directory \"\" - - - na' \\",
    "  'gone.csv missing \"\" - - - na' \\",
    "  'null_lines.csv csv \"\" 100 - - na'; do",
    "  eval \"set -- $spec\"",
    "  if out=$(agy_csv_detect \"$1\" \"$2\" \"$3\" \"$4\" \"$5\" \"$6\" \"$7\" 9888); then",
    "    printf 'UNEXPECTED_HIT:%s:%s\\n' \"$1\" \"$out\"",
    "  else",
    "    printf 'miss:%s:rc=%d:out=%s\\n' \"$1\" \"$?\" \"$out\"",
    "  fi",
    "done",
  ].join("\n"))
  assert.equal(misses, [
    "miss:notes.txt:rc=1:out=",
    "miss:a.json:rc=1:out=",
    "miss:readme.md:rc=1:out=",
    "miss:main.py:rc=1:out=",
    "miss:bad.csv:rc=1:out=",
    "miss:elf.csv:rc=1:out=",
    "miss:dir:rc=1:out=",
    "miss:gone.csv:rc=1:out=",
    "miss:null_lines.csv:rc=1:out=",
  ].join("\n") + "\n")
})

test("csv detect declares requiredTools=awk even when awk is absent from PATH", (t) => {
  const cwd = formatFixture(t, {})
  const env = clientPath(cwd, ["bash"])
  const out = runCsv(cwd, [
    "command -v awk >/dev/null 2>&1 && exit 99",
    "agy_csv_detect report.csv csv '' 50 3 20 yes 9888",
    "agy_csv_detect report.tsv tsv '' 50 3 20 yes 9888",
  ].join("\n"), env)
  assert.equal(out, "csv\tcol\tawk\ntsv\tcol\tawk\n")
})

test("csv outline reports header, row count, row blocks and empty for parentAddress", (t) => {
  if (!hasAwk) return t.skip("awk is not installed on this machine")
  const rows = Array.from({ length: 215 }, (_, i) => `${i + 1},"User, ${i + 1}",City${i + 1}`)
  const bigCsv = ["id,\"full, name\",city", ...rows].join("\n") + "\n"
  const cwd = formatFixture(t, {
    "big.csv": bigCsv,
    "small.tsv": "id\tname\tprice\n1\tWidget\t9.99\n2\tGadget\t19.50\n",
    "header_only.csv": "a,b,c\n",
    "empty.csv": "",
  })

  const bigOut = runCsv(cwd, "agy_csv_outline big.csv")
  const bigLines = bigOut.trimEnd().split("\n")
  assert.equal(bigLines.length, 4)
  assert.equal(bigLines[0], `header\t${Buffer.byteLength('id,"full, name",city')}\trows=215 lines=216 cols=3: id,"full, name",city`)
  assert.match(bigLines[1], /^row 2:101\t\d+\trows 2:101 \(100 rows\)$/)
  assert.match(bigLines[2], /^row 102:201\t\d+\trows 102:201 \(100 rows\)$/)
  assert.match(bigLines[3], /^row 202:216\t\d+\trows 202:216 \(15 rows\)$/)

  assert.equal(runCsv(cwd, "agy_csv_outline big.csv 'row 2:101'"), "")
  assert.equal(runCsv(cwd, "agy_csv_outline header_only.csv"), "header\t5\trows=0 lines=1 cols=3: a,b,c\n")
  assert.equal(runCsv(cwd, "agy_csv_outline empty.csv"), "")

  const tsvOut = runCsv(cwd, "agy_csv_outline small.tsv")
  const tsvLines = tsvOut.trimEnd().split("\n")
  assert.equal(tsvLines.length, 2)
  assert.equal(tsvLines[0].split("\t").length, 3)
  assert.equal(tsvLines[0], "header\t13\trows=2 lines=3 cols=3: id,name,price")
  assert.equal(tsvLines[1], `row 2:3\t${Buffer.byteLength("1\tWidget\t9.99\n2\tGadget\t19.50\n")}\trows 2:3 (2 rows)`)
})

test("csv search handles quoted commas, escaped quotes, regex, ignoreCase, context and maxMatches", (t) => {
  if (!hasAwk) return t.skip("awk is not installed on this machine")
  const hdr = 'id,"full, name",city,note'
  const row2 = '1,"Alice, Bob","New York, NY","say ""hi"""'
  const row3 = "2,Carol,Tokyo,vip"
  const row4 = "3,Dave,Paris,VIP"
  const row5 = "4,Eve,Berlin,regular"
  const b2 = Buffer.byteLength(row2)
  const b3 = Buffer.byteLength(row3)
  const b4 = Buffer.byteLength(row4)
  const b5 = Buffer.byteLength(row5)
  const tsvRow2 = 'A-1\t12" monitor\t199.50'
  const bt2 = Buffer.byteLength(tsvRow2)
  const cwd = formatFixture(t, {
    "people.csv": [hdr, row2, row3, row4, row5].join("\n") + "\n",
    "items.tsv": [
      "sku\tdesc\tprice",
      tsvRow2,
      "B-2\tusb cable\t9.99",
    ].join("\n") + "\n",
  })

  // Quoted comma does not shift column attribution
  assert.equal(
    runCsv(cwd, `agy_csv_search people.csv 'New York, NY' 0 0 0 10`),
    `row 2 col city\t${b2}\t${row2}\n`,
  )

  // Escaped quote unescaping inside quoted field
  assert.equal(
    runCsv(cwd, `agy_csv_search people.csv 'say "hi"' 0 0 0 10`),
    `row 2 col note\t${b2}\t${row2}\n`,
  )

  // Header match
  assert.equal(
    runCsv(cwd, `agy_csv_search people.csv city 0 0 0 10`),
    `row 1 col city\t${Buffer.byteLength(hdr)}\t${hdr}\n`,
  )

  // Regex + ignoreCase + context + maxMatches=1 (line 4 emitted as context, not 2nd match)
  assert.equal(
    runCsv(cwd, `agy_csv_search people.csv '^vip$' 1 1 1 1`),
    [
      `row 2\t${b2}\t${row2}`,
      `row 3 col note\t${b3}\t${row3}`,
      `row 4\t${b4}\t${row4}`,
    ].join("\n") + "\n",
  )

  // Consecutive matches with context do not duplicate overlapping lines
  assert.equal(
    runCsv(cwd, `agy_csv_search people.csv '^vip$' 1 1 1 2`),
    [
      `row 2\t${b2}\t${row2}`,
      `row 3 col note\t${b3}\t${row3}`,
      `row 4 col note\t${b4}\t${row4}`,
      `row 5\t${b5}\t${row5}`,
    ].join("\n") + "\n",
  )

  // Regex backslash escape preserved (not mangled by awk -v)
  assert.equal(
    runCsv(cwd, `agy_csv_search items.tsv '199\\.50' 1 0 0 5`),
    `row 2 col price\t${bt2}\t${tsvRow2}\n`,
  )

  // Mid-field quote in TSV does not break column parsing
  assert.equal(
    runCsv(cwd, `agy_csv_search items.tsv 'monitor' 0 0 0 5`),
    `row 2 col desc\t${bt2}\t${tsvRow2}\n`,
  )
})

test("csv read slices row ranges with header, columns, search addresses and past-EOF", (t) => {
  if (!hasAwk) return t.skip("awk is not installed on this machine")
  const cwd = formatFixture(t, {
    "people.csv": [
      'id,"full, name",city,note',
      '1,"Alice, Bob","New York, NY",vip',
      "2,Carol,Tokyo,regular",
      '3,"Dan, Jr.",London,vip',
    ].join("\n") + "\n",
    "items.tsv": [
      "sku\tdesc\tprice",
      "A-1\tmonitor\t199.50",
      "B-2\tcable\t9.99",
    ].join("\n") + "\n",
  })

  // Row range preserves header
  assert.equal(
    runCsv(cwd, "agy_csv_read people.csv 'row 3:4'"),
    [
      'id,"full, name",city,note',
      "2,Carol,Tokyo,regular",
      '3,"Dan, Jr.",London,vip',
    ].join("\n") + "\n",
  )

  // Range starting at 1 prints header only once
  assert.equal(
    runCsv(cwd, "agy_csv_read people.csv 'row 1:2'"),
    [
      'id,"full, name",city,note',
      '1,"Alice, Bob","New York, NY",vip',
    ].join("\n") + "\n",
  )

  // Header only and single row
  assert.equal(runCsv(cwd, "agy_csv_read people.csv header"), 'id,"full, name",city,note\n')
  assert.equal(
    runCsv(cwd, "agy_csv_read people.csv 'row 3'"),
    ['id,"full, name",city,note', "2,Carol,Tokyo,regular"].join("\n") + "\n",
  )

  // Column name (including quoted column name with comma)
  assert.equal(
    runCsv(cwd, "agy_csv_read people.csv city"),
    ["city", '"New York, NY"', "Tokyo", "London"].join("\n") + "\n",
  )
  assert.equal(
    runCsv(cwd, "agy_csv_read people.csv 'full, name'"),
    ['"full, name"', '"Alice, Bob"', "Carol", '"Dan, Jr."'].join("\n") + "\n",
  )

  // Round-trip from search address
  const hit = runCsv(cwd, "agy_csv_search people.csv London 0 0 0 1").trimEnd()
  const hitAddr = hit.split("\t")[0]
  assert.equal(hitAddr, "row 4 col city")
  assert.equal(runCsv(cwd, `agy_csv_read people.csv '${hitAddr}'`), "city\nLondon\n")

  // Row range + multiple columns
  assert.equal(
    runCsv(cwd, "agy_csv_read people.csv 'row 2:3 col \"full, name\",city'"),
    [
      '"full, name",city',
      '"Alice, Bob","New York, NY"',
      "Carol,Tokyo",
    ].join("\n") + "\n",
  )

  // Past-EOF range returns empty and unknown column returns empty
  assert.equal(runCsv(cwd, "agy_csv_read people.csv 'row 10:20'"), "")
  assert.equal(runCsv(cwd, "agy_csv_read people.csv nonexistent_col"), "")

  // Numeric range shorthand and explicit col prefix
  assert.equal(
    runCsv(cwd, "agy_csv_read people.csv '2:3'"),
    [
      'id,"full, name",city,note',
      '1,"Alice, Bob","New York, NY",vip',
      "2,Carol,Tokyo,regular",
    ].join("\n") + "\n",
  )
  assert.equal(runCsv(cwd, "agy_csv_read people.csv 'col city'"), ["city", '"New York, NY"', "Tokyo", "London"].join("\n") + "\n")

  // TSV read
  assert.equal(runCsv(cwd, "agy_csv_read items.tsv price"), "price\n199.50\n9.99\n")
})

test("csv adapter handles UTF-8 Chinese, BOM and CRLF regardless of caller locale", (t) => {
  if (!hasAwk) return t.skip("awk is not installed on this machine")
  const bom = Buffer.from([0xef, 0xbb, 0xbf])
  const body = Buffer.from([
    "编号,姓名,城市,备注",
    '1,"张, 三",北京,"重要""VIP""客户"',
    "2,李四,上海,普通",
  ].join("\r\n") + "\r\n", "utf8")
  const cwd = formatFixture(t, {
    "cn_bom.csv": Buffer.concat([bom, body]),
    "cn.csv": [
      "编号,姓名,城市",
      '1,"张, 三",北京',
      "2,李四,上海",
    ].join("\n") + "\n",
  })

  // Call without export LC_ALL=C in caller shell to ensure internal LC_ALL=C byte counts
  const runUtf8 = (cmd) => clientBash(cwd, `export LC_ALL=C.UTF-8 LANG=C.UTF-8 2>/dev/null || true\n${csv.shell}\n${cmd}`)

  const line1Bytes = Buffer.byteLength("编号,姓名,城市") // 6 CJK chars * 3 + 2 commas = 20
  const line2Bytes = Buffer.byteLength('1,"张, 三",北京') // 1 + 1 + 1 + 3 + 2 + 3 + 1 + 1 + 6 = 19
  const outline = runUtf8("agy_csv_outline cn.csv")
  assert.equal(outline, [
    `header\t${line1Bytes}\trows=2 lines=3 cols=3: 编号,姓名,城市`,
    `row 2:3\t${line2Bytes + 1 + Buffer.byteLength("2,李四,上海") + 1}\trows 2:3 (2 rows)`,
  ].join("\n") + "\n")

  assert.equal(
    runUtf8("agy_csv_search cn.csv 北京 0 0 0 5"),
    `row 2 col 城市\t${line2Bytes}\t1,"张, 三",北京\n`,
  )
  assert.equal(runUtf8("agy_csv_read cn.csv 城市"), "城市\n北京\n上海\n")

  // CRLF + BOM: BOM stripped from column 1 name, CR stripped from last column and snippet
  const bomSearch = runUtf8("agy_csv_search cn_bom.csv '重要\"VIP\"' 0 0 0 5")
  assert.doesNotMatch(bomSearch, /\r/)
  assert.equal(
    bomSearch,
    `row 2 col 备注\t${Buffer.byteLength('1,"张, 三",北京,"重要""VIP""客户"')}\t1,"张, 三",北京,"重要""VIP""客户"\n`,
  )
  assert.equal(runUtf8("agy_csv_read cn_bom.csv 编号"), "编号\n1\n2\n")
  assert.equal(runUtf8("agy_csv_read cn_bom.csv 'row 3 col 备注'"), "备注\n普通\n")
})
