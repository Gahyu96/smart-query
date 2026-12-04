import assert from "node:assert/strict"
import { test } from "node:test"
import binary from "../../structured-query/formats/binary.mjs"
import { clientBash, formatFixture } from "./runner.mjs"

function setup(t, files, tools = []) {
  const cwd = formatFixture(t, files)
  for (const tool of tools) {
    if (!clientBash(cwd, `command -v ${tool} || true`).trim()) {
      t.skip(`本机缺少 ${tool}`)
      return
    }
  }
  return cmd => clientBash(cwd, `export LC_ALL=C\n${binary.shell}\n${cmd}`)
}

test("detect keeps ELF and binary hints without any external tools", t => {
  const run = setup(t, {})
  assert.equal(run(`PATH=/nonexistent
    agy_binary_detect a binary application/octet-stream - - - na 100
    agy_binary_detect a elf application/x-executable 9 - - na 100
    for hint in text zip pdf missing; do
      agy_binary_detect a "$hint" application/octet-stream - - - no 100; [ "$?" = 1 ] || exit 1
    done`), "binary\toffset\tpython3,od\nelf\toffset\tpython3,od\n")
})

test("outline partitions header and fixed blocks, with no child addresses", t => {
  const data = Buffer.alloc(4114)
  data.write("\x7fELF")
  const run = setup(t, { data, empty: "", raw: Buffer.from([255]) }, ["python3"])
  if (!run) return
  assert.equal(run("agy_binary_outline data"),
    `0:16\t16\tELF header: ${data.subarray(0, 16).toString("hex")}\n16:4096\t4096\tblock\n4112:2\t2\tblock\n`)
  assert.equal(run("agy_binary_outline data 16:4096; agy_binary_outline empty"), "")
  assert.equal(run("agy_binary_outline raw"), "0:1\t1\tbinary header: ff\n")
})

test("search reports printable UTF-8 runs at byte offsets, with limits and context", t => {
  const data = Buffer.concat([Buffer.from("prev\0中文\.Needle\tNEXT\r\n"), Buffer.from([255]), Buffer.from("needle")])
  const run = setup(t, { data }, ["python3"])
  if (!run) return
  assert.equal(run("agy_binary_search data '.needle' 0 1 1 1"),
    "0:4\t4\tprev\n5:13\t13\t中文.Needle\n19:4\t4\tNEXT\n")
  assert.equal(run("agy_binary_search data '中文|^needle$' 1 0 0 2"),
    "5:13\t13\t中文.Needle\n26:6\t6\tneedle\n")
  assert.equal(run("agy_binary_search data 'N..dle' 0 0 0 1"), "")
})

test("read produces only hexadecimal at decimal or hex addresses", t => {
  const data = Buffer.concat([Buffer.alloc(8), Buffer.from("中文"), Buffer.from([0, 255])])
  const run = setup(t, { data }, ["od"])
  if (!run) return
  const out = run("agy_binary_read data 0x8:0x8")
  assert.deepEqual(out.trim().split(/\s+/).slice(1,-1), ["e4", "b8", "ad", "e6", "96", "87", "00", "ff"])
  assert.match(out, /^[0-9a-f\s]+$/)
  assert.equal(run('od() { for arg; do case "$arg" in 0x*) return 2;; esac; done; command od "$@"; }; agy_binary_read data 0x8:0x8'), out)
  assert.equal(run("agy_binary_read data 008:08"), out)
  assert.equal(run("agy_binary_read data 0:0x0"), "")
  assert.equal(run("agy_binary_read data 1:-1; [ $? = 2 ]"), "")
})
