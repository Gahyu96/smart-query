import assert from 'node:assert/strict'
import test from 'node:test'
import archive from '../../structured-query/formats/archive.mjs'
import { clientBash, clientPath, formatFixture } from './runner.mjs'

const has = (cwd, tool) => !!clientBash(cwd, `command -v ${tool} || :`).trim()
const run = (cwd, command, env) => clientBash(cwd, `export LC_ALL=C\n${archive.shell}\n${command}`, env)

test('detect declares the per-format tool even with neither extractor installed', t => {
  const cwd = formatFixture(t)
  const env = clientPath(cwd, ['bash'])
  for (const [file, hint, fmt, tool] of [
    ['blob', 'zip', 'zip', 'unzip'], ['demo.JAR', 'zip', 'jar', 'unzip'],
    ['blob', 'tar', 'tar', 'tar'], ['a.tar.gz', 'gzip', 'tar.gz', 'tar'], ['a.TGZ', 'gzip', 'tar.gz', 'tar'],
  ]) assert.equal(run(cwd, `agy_archive_detect '${file}' '${hint}' - - - - na 80`, env), `${fmt}\tmember\t${tool}\n`)
  for (const [file, hint] of [['a.gz', 'gzip'], ['a.txt', 'text'], ['a.zip', 'missing']]) {
    assert.equal(run(cwd, `agy_archive_detect '${file}' '${hint}' - - - - na 80; test $? = 1`, env), '')
  }
})

const content = '第一行\nneedle only in contents\n\n'
for (const [ext, tool, bsd] of [['zip','unzip'], ['jar','unzip'], ['tar','tar'], ['tar.gz','tar'], ['tgz','tar'], ['tar','tar',true]]) {
  test(`list, search and read ${ext}${bsd ? ' (BSD tar)' : ''}`, t => {
    const cwd = formatFixture(t, {
      '目录/Read Me.txt': content, 'empty': '', 'bad': Buffer.from('partial\0secret'), 'invalid': Buffer.from([0xc0, 0xaf]),
    })
    if (!has(cwd, tool)) return t.skip(`missing ${tool}`)
    const file = `bundle.${ext}`
    const names = "'目录/Read Me.txt' empty bad invalid"
    if (tool === 'unzip') {
      if (has(cwd, 'python3')) clientBash(cwd, `python3 -I -m zipfile -c ${file} ${names.replace("'目录/Read Me.txt'", "'目录'")}`)
      else if (has(cwd, 'zip')) clientBash(cwd, `zip -q ${file} ${names}`)
      else return t.skip('missing python3 or zip for fixture creation')
    } else {
      if (bsd && !has(cwd, 'bsdtar')) return t.skip('missing bsdtar for BSD listing check')
      if (ext !== 'tar' && !has(cwd, 'gzip')) return t.skip('missing gzip for compressed tar fixture')
      clientBash(cwd, `tar -c${ext === 'tar' ? '' : 'z'}f ${file} ${names}`)
    }
    if (bsd && process.platform === 'win32') {
      // Probe the tool, not the adapter, on the same known UTF-8 tar as the GNU case.
      const names = clientBash(cwd, `LC_ALL=C.UTF-8 bsdtar -tf ${file}`).trimEnd().split(/\r?\n/)
      assert.deepEqual(names.slice(1), ['empty', 'bad', 'invalid'])
      if (names[0] !== '目录/Read Me.txt' && names[0]?.endsWith('/Read Me.txt'))
        return t.skip('Windows bsdtar does not list the Chinese member name in UTF-8')
    }
    const call = cmd => run(cwd, (bsd ? 'tar() { bsdtar "$@"; }\n' : '') + cmd)
    const n = Buffer.byteLength(content)
    const outline = call(`agy_archive_outline ${file}`)
    assert.ok(outline.split('\n').includes(`目录/Read Me.txt\t${n}`), outline)
    assert.equal(call(`agy_archive_outline ${file} '目录'`), '')
    assert.equal(call(`agy_archive_search ${file} 'read me' 0 1 0 1`), `目录/Read Me.txt\t${n}\t目录/Read Me.txt\n`)
    assert.equal(call(`agy_archive_search ${file} '^目录/.+txt$' 1 0 0 1`), `目录/Read Me.txt\t${n}\t目录/Read Me.txt\n`)
    assert.equal(call(`agy_archive_search ${file} needle 0 0 0 10`), '')
    assert.equal(call(`agy_archive_read ${file} '目录/Read Me.txt'`), content)
    assert.equal(call(`agy_archive_read ${file} empty`), '')
    for (const addr of ['bad', 'invalid', '*', 'missing']) assert.equal(call(`agy_archive_read ${file} '${addr}'; test $? != 0`), '')
  })
}
