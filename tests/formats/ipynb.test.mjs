import assert from "node:assert/strict"
import { test } from "node:test"
import ipynb from "../../structured-query/formats/ipynb.mjs"
import { clientBash, clientPath, formatFixture } from "./runner.mjs"

const md = "开头\n## 标题\n"
const code = ["左\n", "Ä.B\n", "ä.b\n", "尾\n"]
const notebook = JSON.stringify({ cells: [
  { cell_type: "markdown", source: md },
  { cell_type: "code", source: code, outputs: [{ output_type: "display_data", data: { "image/png": "SECRET".repeat(1000) } }] },
  { cell_type: "raw", source: "axb\nä.b" },
] })
function setup(t) {
  const cwd = formatFixture(t, { "a.ipynb": notebook })
  if (!clientBash(cwd, "command -v jq || :").trim()) { t.skip("client jq not installed"); return }
  return (cmd) => clientBash(cwd, `${ipynb.shell}\n${cmd}`)
}

test("detect uses the probe hint and still declares jq when it is unavailable", (t) => {
  const cwd = formatFixture(t)
  const env = clientPath(cwd, ["bash"])
  const out = clientBash(cwd, `${ipynb.shell}\ncommand -v jq && exit 4
agy_ipynb_detect a.ipynb ipynb - - - - na 100 || exit 2
agy_ipynb_detect a.ipynb binary - - - - no 100; test $? -eq 1`, env)
  assert.equal(out, "ipynb\tjsonpath\tjq\n")
})
test("outline counts UTF-8 source bytes, labels cell types and stops at a cell", (t) => {
  const run = setup(t); if (!run) return
  assert.equal(run("agy_ipynb_outline a.ipynb"), `cell:1\t${Buffer.byteLength(md)}\tmarkdown: 标题\ncell:2\t${Buffer.byteLength(code.join(""))}\tcode\ncell:3\t8\traw\n`)
  assert.equal(run("agy_ipynb_outline a.ipynb cell:2"), "")
})
test("search supports Unicode case folding, literal punctuation, regex, context and global hit limit", (t) => {
  const run = setup(t); if (!run) return
  assert.equal(run("agy_ipynb_search a.ipynb 'ä.b' 0 1 1 2"), "cell:2:1\t3\t左\ncell:2:2\t4\tÄ.B\ncell:2:3\t4\tä.b\ncell:2:4\t3\t尾\n")
  assert.equal(run("agy_ipynb_search a.ipynb '^a.b$' 1 0 0 1"), "cell:3:1\t3\taxb\n")
  assert.equal(run("agy_ipynb_search a.ipynb SECRET 0 0 0 1"), "")
})
test("addressed read preserves source, summarizes MIME outputs and supports line selection", (t) => {
  const run = setup(t); if (!run) return
  assert.equal(run("agy_ipynb_read a.ipynb 1"), md)
  assert.equal(run("agy_ipynb_read a.ipynb cell:2"), `${code.join("")}\n[outputs: 1]\ndisplay_data\timage/png\n`)
  assert.equal(run("agy_ipynb_read a.ipynb cell:1:2"), "## 标题\n")
  assert.equal(run("agy_ipynb_read a.ipynb cell:1:8"), "")
  assert.equal(run("agy_ipynb_read a.ipynb cell:0"), "")
})
