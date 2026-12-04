import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import renderPack from "../../structured-query/core/pack.mjs"
import locator from "../../structured-query/core/loc-lite.mjs"
import { clientBash, clientPath, formatFixture, locationLines, query } from "./runner.mjs"

const list = (options = {}) => ({ op: "list", path: "tree", ...options })
const read = (path, options = {}) => ({ op: "read", path, ...options })
const within = (out) => { assert.ok(out.length <= 8000); assert.ok(Buffer.byteLength(out) <= 9888); assert.doesNotMatch(out, /\[truncated|�/) }

test("list filters before fold, lists short names, and fetches detail only when requested", (t) => {
  const files = Object.fromEntries(Array.from({ length: 42 }, (_, i) => [`tree/big/f${i}.dat`, "aa"]))
  const cwd = formatFixture(t, { ...files, "tree/.git/config": "skip", "tree/a.txt": "a".repeat(12288), "tree/b.txt": "no", "tree/sub/c.txt": "abcdef" })
  fs.utimesSync(path.join(cwd, "tree/a.txt"), new Date("2026-12-01T12:00:00Z"), new Date("2026-12-01T12:00:00Z"))
  const plain = query(cwd, [list({ depth: 2 })])
  assert.match(plain, /\na\.txt 12K\n/)
  assert.match(plain, /\nbig\/ \(42 files, 84B\)\n/)
  assert.match(plain, /\nsub\/\n  c\.txt 6B\n/)
  assert.match(plain, /已跳过 1 个/)
  assert.doesNotMatch(plain, /f41|owner=|mtime=|mode=|2026-12-01|\.git|\n\.\.?\s/)
  const filtered = query(cwd, [list({ depth: 2, fields: ["mode", "mtime", "owner"], glob: "*.txt", type: "f", newer: "2026-11-30", older: "2026-12-02", min_size: 10000, max_size: 20000 })], { TZ: "UTC" })
  assert.match(filtered, /过滤后 1 项，已省略 46 项/)
  assert.match(filtered, /a\.txt 12K mode=-r\S+ mtime=2026-12-01 12:00 owner=\S+/)
  assert.doesNotMatch(filtered, /big\/|b\.txt|c\.txt/)
  assert.match(query(cwd, [list({ path: "tree/b.txt", newer: "2d", fields: ["owner"] })]), /b\.txt 2B owner=\S+/)
  const one = query(cwd, [list({ path: "tree/sub", type: "d", max_size: 1 })]); assert.match(one, /过滤后 0 项，已省略 1 项/)
})

test("search groups relative paths, centers UTF-8 snippets, counts omitted hits and rejects nested PDF", (t) => {
  const files = Object.fromEntries(Array.from({ length: 67 }, (_, i) => [`tree/f${i}.txt`, "needle\n"]))
  const cwd = formatFixture(t, { ...files, "tree/long.md": `${"中".repeat(700)}NEEDLE${"文".repeat(400)}\n`, "tree/pretend.txt": "%PDF-1.4\nneedle SECRET\n" })
  const out = query(cwd, [{ op: "search", path: "tree", pattern: "needle", ignore_case: true, glob: "*.md" }]); within(out)
  const snippet = /long\.md \(1 处\)\nL1:C626-C865: …中+NEEDLE文+…/
  assert.match(out, snippet)
  const noRg = clientPath(cwd, ['bash','find','head','wc','tr','od','awk','sort','file','grep','stat','cut'])
  assert.match(query(cwd, [{ op: "search", path: "tree", pattern: "needle", ignore_case: true, glob: "*.md" }], noRg), snippet)
  assert.match(query(cwd, [read("tree/long.md", { address: "L1:C626-C865" })]), /中+NEEDLE文+/)
  assert.doesNotMatch(out, /tree\/long\.md/)
  const all = query(cwd, [{ op: "search", path: "tree", pattern: "needle", ignore_case: true }]); within(all)
  assert.match(all, /其余 8 文件 8 处未显示/)
  assert.match(all, /已跳过 1 个非文本/)
  assert.doesNotMatch(all, /SECRET|pretend\.txt/)
  const many = query(cwd, Array.from({ length: 8 }, () => ({ op: "search", paths: Array.from({ length: 16 }, (_, i) => `tree/f${i}.txt`), pattern: "unmatched" }))); within(many)
  assert.ok(locationLines(many).length >= 16)
  if (locationLines(many).length < 128) assert.match(many, /定位头超过批次预算；请分批查询/)
})

test('directory search falls back when grep accepts --null but prints path:count', t => {
  const cwd = formatFixture(t, { 'tree/sub/a file.md': 'needle\n', 'tree/other.txt': 'needle\n' })
  const env = clientPath(cwd,['bash','find','head','wc','tr','od','awk','sort','file','stat','cut'])
  // Accept --null but drop it, like Apple BSD grep. Delegate the actual counting.
  fs.writeFileSync(path.join(env.SMART_TEST_PATH || env.PATH, 'grep'), `#!/bin/bash
args=(); for a; do [[ $a = --null ]] || args+=("$a"); done
exec /usr/bin/grep "\${args[@]}"
`, { mode: 0o755 })
  const out = query(cwd, [{ op:'search', path:'tree', pattern:'needle', glob:'*.md' }], env)
  assert.match(out, /sub\/a file\.md \(1 处\)\n1: needle/)
  assert.doesNotMatch(out, /other\.txt/)
})

test("packer keeps complete blocks within both limits; unread addresses reject stale fingerprints", (t) => {
  const main = Array.from({ length: 30 }, (_, i) => `${i % 10 === 0 ? `## Heading ${i}` : `row${i} `}${"中🙂".repeat(82)}`).join("\n") + "\n"
  const cwd = formatFixture(t, { "guide.md": main, "small.txt": "first\nsecond\n", "huge.py": Array.from({ length: 42 }, (_, i) => `def f${i}():\n    # ${"x".repeat(800)}\n`).join("") })
  const out = query(cwd, [read("guide.md"), read("small.txt", { address: "2" })]); within(out)
  assert.match(out, /\n2:second\n/)
  assert.match(out, /未读目录:\n/)
  assert.match(out, /Heading \d+/)
  const fp = out.match(/fp=(\d+:\d+)/)?.[1]; assert.ok(fp)
  assert.match(out, /若已足以回答，不必读剩余块\n$/)
  assert.match(query(cwd, [read("guide.md", { address: "1", fingerprint: fp })]), /1:## Heading 0/)
  fs.appendFileSync(path.join(cwd, "guide.md"), "change\n")
  assert.match(query(cwd, [read("guide.md", { address: "1", fingerprint: fp })]), /文件已变更/)
  const huge = query(cwd, [read("huge.py")]); within(huge)
  assert.match(huge, /拆出 42 块共 \d+ KB，通常无需全读/)
  assert.match(huge, /\n1:def f0\(\):\n2:    # x+/)
  assert.doesNotMatch(huge, /\n3:def f1/)
  const ascii = "x".repeat(3600)+"\n"
  fs.writeFileSync(path.join(cwd,"ascii"), ascii.repeat(4))
  const asciiOut = query(cwd, Array.from({length:4},(_,i)=>read("ascii",{start:i+1,end:i+1}))); within(asciiOut)
  assert.ok(asciiOut.length > 7000)
  for(const line of asciiOut.split("\n").filter((line) => /^\d+:x/.test(line))) assert.equal(line.length, 3602)
})


test('directory counts accept native Windows CRLF and BSD grep without --null', t => {
  const cwd = formatFixture(t, { 'tree/sub/a file.txt':'needle\n' })
  const q = [{op:'search',path:'tree',pattern:'needle'}]
  const env = clientPath(cwd,['bash','find','head','wc','tr','od','awk','sort','file','grep','stat','cut'])
  if (process.platform === 'win32') { assert.match(query(cwd,q), /sub\/a file\.txt \(1 处\)/); return }
  fs.renameSync(path.join(env.PATH,'awk'),path.join(env.PATH,'system-awk'))
  fs.writeFileSync(path.join(env.PATH,'awk'), `#!/bin/sh\nfor arg; do case "$arg" in *'/\\000/'*) exit 2;; esac; done\nexec system-awk "$@"\n`,{mode:0o755})
  const check = query(cwd,[{op:'read',path:'tree/sub/a file.txt',end:1}],env)
  assert.match(check,/format=text.*\n1:needle/)
  fs.writeFileSync(path.join(env.PATH,'rg'), `#!/bin/sh\nprintf 'tree\\\\sub\\\\a file.txt\\0%s\\r\\n' 1\n`, {mode:0o755})
  assert.match(query(cwd,q,{...env,OSTYPE:'msys'}), /sub\/a file\.txt \(1 处\)\n1: needle/)
  fs.writeFileSync(path.join(env.PATH,'rg'), `#!/bin/sh\nprintf 'C:/work/tree\\\\sub\\\\a file.txt\\0%s\\n' 1\n`, {mode:0o755})
  fs.writeFileSync(path.join(env.PATH,'cygpath'), `#!/bin/sh\ncase "$2" in C:/work/*) printf '%s/%s\\n' "$PWD" "\${2#C:/work/}";; *) exit 2;; esac\n`, {mode:0o755})
  for (const op of [q[0], {...q[0],paths:['tree'],path:undefined}]) {
    if (op.path===undefined) delete op.path
    assert.match(query(cwd,[op],{...env,OSTYPE:'msys'}),/\nsub\/a file\.txt \(1 处\)\n1: needle/)
  }
  fs.unlinkSync(path.join(env.PATH,'rg')); fs.unlinkSync(path.join(env.PATH,'grep'))
  fs.writeFileSync(path.join(env.PATH,'grep'), '#!/bin/sh\ncase "$1" in --null|*Z*) exit 2;; esac\nexec /usr/bin/grep "$@"\n',{mode:0o755})
  assert.match(query(cwd,q,env),/sub\/a file\.txt \(1 处\)\n1: needle/)
  fs.unlinkSync(path.join(env.PATH,'find'))
  assert.match(query(cwd,[{...q[0],path:'tree/sub/a file.txt'}],env),/a file\.txt \(1 处\)\n1: needle/)
})


test('pack accepts exact UTF-8 and UTF-16 budgets and rejects one unit less', t => {
  const cwd = formatFixture(t)
  for (const text of ['abc', '中文', '🙂', 'a中🙂']) {
    const bytes = Buffer.byteLength(text), chars = text.length
    const got = clientBash(cwd, `export LC_ALL=C\n${renderPack({})}\nb=0 c=0; chg 1 '${text}';
for budget in '${bytes} ${chars}' '${bytes-1} ${chars}' '${bytes} ${chars-1}'; do
  read BYTE_LIMIT CHAR_LIMIT <<< "$budget"; if fit; then echo fits; else echo omit; fi
done`)
    assert.equal(got, 'fits\nomit\nomit\n')
  }
})

test('ordered candidate stream counts rejected PDFs across a batch boundary', t => {
  const cwd = formatFixture(t, {'tree/z.txt':'needle Z\n', 'tree/a.txt':'needle A\n', 'tree/bad.txt':'%PDF-1.4\nneedle SECRET\n'})
  const env = clientPath(cwd,['bash','grep','head','file','od','tr','awk','sort','wc','stat','cut'])
  // Control rg's candidate order independently of filesystem enumeration order.
  fs.writeFileSync(path.join(env.SMART_TEST_PATH || env.PATH, 'rg'), `#!/bin/bash
printf 'tree/z.txt\\0%s\\n' 1
for ((i=0;i<128;i++)); do printf 'tree/bad.txt\\0%s\\n' 1; done
printf 'tree/a.txt\\0%s\\n' 1\n`, {mode:0o755})
  for (const target of [{path:'tree'}, {paths:['tree']}]) {
    const out = query(cwd,[{op:'search',pattern:'needle',...target}], {...env,OSTYPE:'msys'})
    assert.match(out, /已跳过 128 个非文本/)
    assert.match(out, /z\.txt \(1 处\)\n1: needle Z\na\.txt \(1 处\)\n1: needle A/)
    assert.doesNotMatch(out, /SECRET|bad\.txt/)
  }
  assert.match(query(cwd,[{op:'search',path:'tree/a.txt',pattern:'needle'}],env), /a\.txt \(1 处\)\n1: needle A/)
})

test('light locator distinguishes empty input, conclusive MIME, and signature fallback', t => {
  const cwd = formatFixture(t, {empty:'', sample:'plain text\n', disguised:'%PDF-1.4\n'})
  const out = clientBash(cwd, `export LC_ALL=C\n${locator}
file(){ printf '%s\\n' "$mime"; }
od(){ echo called >> od.calls; command od "$@"; }
for pair in 'empty binary' 'sample application/pdf' 'sample application/octet-stream;charset=binary' 'disguised text/plain' 'sample text/plain'; do
  read -r name mime <<< "$pair"; agy_loc "$name" 0; echo "$?"; done`)
  assert.equal(out,'0\n1\n1\n1\n0\n')
  assert.equal(fs.readFileSync(path.join(cwd,'od.calls'),'utf8').trim().split(/\r?\n/).length,2)
})


test('list keeps metadata aligned across the 256-entry stat boundary', t => {
  const files = Object.fromEntries(Array.from({length:257}, (_,i) =>
    [`tree/f${String(i).padStart(3,'0')}`, i>=255 ? 'x'.repeat(i) : '']))
  const cwd = formatFixture(t,files)
  const q = [list({min_size:255,fields:['mode','owner','mtime']})]
  const out = query(cwd,q)
  assert.match(out,/f255 255B mode=\S+ owner=\S+ mtime=\d{4}-/)
  assert.match(out,/f256 256B mode=\S+ owner=\S+ mtime=\d{4}-/)
  assert.match(out,/过滤后 2 项，已省略 255 项/)
  if (process.platform === 'linux') assert.equal(query(cwd,q,{OSTYPE:'msys'}),out)
})
