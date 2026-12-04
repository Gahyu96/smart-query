import assert from 'node:assert/strict'
import { test } from 'node:test'
import parquet from '../../structured-query/formats/parquet.mjs'
import { clientBash, clientPath, formatFixture } from './runner.mjs'

const detect = 'agy_parquet_detect input parquet application/octet-stream - - - na 9888'
test('parquet detection follows the probe and still requests a real executable when neither backend exists', t => {
  const cwd = formatFixture(t)
  const run = cmd => clientBash(cwd, `${parquet.shell}\n${cmd}`, clientPath(cwd, ['bash']))
  assert.equal(run(detect), 'parquet\tcol\tduckdb\n')
  assert.equal(run('agy_parquet_detect input text text/plain 1 1 1 yes 9888; test $? = 1'), '')
  assert.equal(run('agy_parquet_outline input rowgroup:0'), '')
})

for (const backend of ['duckdb', 'python3']) test(`${backend}: metadata, UTF-8 search, row group and column previews`, t => {
  const cwd = formatFixture(t)
  const present = backend === 'duckdb' ? 'command -v duckdb' : "python3 -IB -c 'import pyarrow.parquet'"
  if (!clientBash(cwd, `if ${present} >/dev/null 2>&1; then echo yes; fi`).trim()) {
    return t.skip(backend === 'duckdb' ? 'DuckDB CLI 未安装' : 'Python 3 或 PyArrow 未安装')
  }
  const env = clientPath(cwd, ['bash', backend, 'awk', 'grep'])
  const run = cmd => clientBash(cwd, `${parquet.shell}\n${cmd}`, env)
  // DuckDB's vector-sized groups let both writers create the same two groups.
  const file = "样本's.parquet"
  if (backend === 'duckdb') {
    run(`duckdb -batch :memory: -c "COPY (SELECT i, CASE WHEN i=2049 THEN '中文Needle' ELSE 'other' END AS 名称 FROM range(2051) t(i)) TO '样本''s.parquet' (FORMAT parquet, ROW_GROUP_SIZE 2048)" >/dev/null`)
  } else {
    run(`python3 -IB - <<'PY'\nimport pyarrow as pa, pyarrow.parquet as pq\npq.write_table(pa.table({'i':range(2051),'名称':['other']*2049+['中文Needle','other']}), "样本's.parquet", row_group_size=2048)\nPY`)
  }
  const p = `"${file}"`
  assert.equal(run(detect), `parquet\tcol\t${backend}\n`)
  const outline = run(`agy_parquet_outline ${p}`)
  assert.match(outline, /^rowgroup:all\t\d+\trows=2051 rowgroups=2$/m)
  assert.match(outline, /^col:1\t\d+\t"名称" /m)
  assert.match(outline, /^rowgroup:1\t\d+\trows=3$/m)
  assert.equal(run(`agy_parquet_outline ${p} col:1`), '')
  const rows = addr => run(`agy_parquet_read ${p} '${addr}'`).trim().split('\n').map(JSON.parse)
  assert.equal(rows('rowgroup:all').length, 10)
  assert.deepEqual(rows('col:1'), Array(10).fill({ value: 'other' }))
  assert.deepEqual(rows('rowgroup:1').map(r => r.i), [2048, 2049, 2050])
  assert.equal(rows('rowgroup:1:row:1')[0].名称, '中文Needle')
  const hits = run(`agy_parquet_search ${p} '中文n.*e' 1 1 1 1`).trim().split('\n')
  assert.equal(hits.length, 3)
  hits.forEach((hit, i) => {
    const [addr, size, text] = hit.split('\t')
    assert.equal(addr, `rowgroup:1:row:${i}`)
    assert.equal(Number(size), Buffer.byteLength(text))
    assert.equal(JSON.parse(text).i, 2048 + i)
  })
  assert.equal(run(`agy_parquet_search ${p} 'n.*e' 0 1 0 2`), '')
  assert.equal(run(`agy_parquet_search ${p} other 0 0 0 1`).trim().split('\n').length, 1)
})
