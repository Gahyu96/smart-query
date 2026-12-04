import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sqlite from '../../structured-query/formats/sqlite.mjs'
import { clientBash } from './runner.mjs'

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const run = cmd => clientBash(cwd, `set -eu\n${sqlite.shell}\n${cmd}`)
  return { cwd, run }
}

test('detect declares sqlite3 even on an empty PATH; nonmatches stay silent', t => {
  const { run } = fixture(t)
  assert.equal(sqlite.id, 'sqlite')
  assert.equal(run('PATH=; agy_sqlite_detect sample sqlite application/octet-stream 64 - - na 100'), 'sqlite\tmember\tsqlite3\n')
  assert.equal(run('agy_sqlite_detect sample binary application/vnd.sqlite3 64 - - na 100'), 'sqlite\tmember\tsqlite3\n')
  assert.equal(run('agy_sqlite_detect sample.sqlite text text/plain 64 1 64 yes 100 && exit 9; test "$?" = 1'), '')
})

test('parent address has no subdivisions', t => {
  assert.equal(fixture(t).run('agy_sqlite_outline sample.sqlite 客户'), '')
})

test('outline, schema-only search, and read on a clean Unicode database', t => {
  const { cwd, run } = fixture(t)
  if (!run('command -v sqlite3 || :').trim()) return t.skip('本机 PATH 缺少 sqlite3 CLI')
  const name = '数据 ?#%.db'
  const db = `'${name}'`
  run(`sqlite3 -init /dev/null ${db} <<'SQL'
CREATE TABLE "客户" ("DisplayName" TEXT, "附件" BLOB);
INSERT INTO "客户" VALUES ('甲',x'00ff'),('乙',x'01'),('丙',NULL);
CREATE TABLE "O'Brien" (n INTEGER);
CREATE VIEW v AS SELECT * FROM "客户";
SQL`)
  const snapshot = fs.readFileSync(path.join(cwd, name))
  const outline = run(`agy_sqlite_outline ${db}`)
  const titles = outline.trimEnd().split('\n').map(line => {
    const [addr, bytes, title] = line.split('\t')
    assert.equal(+bytes, Buffer.byteLength(title))
    return [addr, title]
  })
  assert.deepEqual(titles.map(row => row[0]), ["O'Brien", '客户'])
  assert.match(titles[0][1], /^0 rows: CREATE TABLE/)
  assert.match(titles[1][1], /^3 rows: CREATE TABLE.*DisplayName.*附件/)
  assert.equal(run(`agy_sqlite_search ${db} 客户 0 0 0 1`), '客户\t6\t客户\n')
  assert.equal(run(`agy_sqlite_search ${db} '^display.*' 1 1 0 1`), '客户\t11\tDisplayName\n')
  assert.equal(run(`agy_sqlite_search ${db} 甲 0 0 0 4`), '')
  const all = run(`agy_sqlite_read ${db} 客户`)
  assert.match(all, /^'甲',X'00FF'\n'乙',X'01'\n'丙',NULL\n$/i)
  assert.equal(run(`agy_sqlite_read ${db} 客户:2:3`), all.slice(all.indexOf('\n') + 1))
  assert.equal(run(`agy_sqlite_read ${db} "O'Brien"`), '')
  for (const addr of ['v', '客户:0:1', '客户:3:2', '客户:1:2;DELETE']) {
    assert.equal(run(`! agy_sqlite_read ${db} '${addr}'`), '')
  }
  assert.deepEqual(fs.readFileSync(path.join(cwd, name)), snapshot)
  assert.deepEqual(fs.readdirSync(cwd), [name])
})
