import assert from "node:assert/strict"
import { test } from "node:test"
import pdf from "../../structured-query/formats/pdf.mjs"
import { clientBash, formatFixture } from "./runner.mjs"

// Three real PDF pages; a ToUnicode map makes the Chinese fixture independent of host fonts.
function samplePdf() {
  const stream = (s) => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`
  const page = (content) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 6 0 R >> >> /Contents ${content} 0 R >>`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
    page(7), page(8), page(9), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 10 0 R >>',
    stream('BT /F1 12 Tf 20 250 Td (AB) Tj 0 -18 Td (Needle.) Tj ET'), stream(''),
    stream('BT /F1 12 Tf 20 250 Td (Needle2) Tj ET'),
    stream('begincmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n1 beginbfrange\n<20> <7e> <0020>\nendbfrange\n2 beginbfchar\n<41> <4e2d>\n<42> <6587>\nendbfchar\nendcmap'),
  ]
  let data = '%PDF-1.4\n'
  const offsets = objects.map((obj, i) => {
    const offset = data.length
    data += `${i + 1} 0 obj\n${obj}\nendobj\n`
    return offset
  })
  const xref = data.length
  data += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) data += `${String(offset).padStart(10, '0')} 00000 n \n`
  return data + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}

test('PDF detection declares Poppler even with no external commands available', (t) => {
  const cwd = formatFixture(t)
  const run = (cmd) => clientBash(cwd, `${pdf.shell}\nPATH=/nonexistent\n${cmd}`)
  assert.equal(pdf.id, 'pdf')
  for (const args of ['pdf -', 'binary application/pdf']) {
    assert.equal(run(`agy_pdf_detect sample ${args} - - - na 9888`), 'pdf\tmember\tpdftotext,pdfinfo\n')
  }
  assert.equal(run('agy_pdf_detect sample text text/plain - - - yes 9888; test "$?" = 1'), '')
})

test('Poppler page outline, UTF-8 search and addressed read on a real PDF', (t) => {
  const cwd = formatFixture(t, { '-demo.pdf': samplePdf() })
  const run = (cmd) => clientBash(cwd, `set -u\n${pdf.shell}\n${cmd}`)
  if (run('command -v pdfinfo >/dev/null && command -v pdftotext >/dev/null && echo yes || :') !== 'yes\n') {
    return t.skip('requires Poppler pdfinfo and pdftotext')
  }
  const pages = [1, 2, 3].map(n => run(`agy_pdf_read -demo.pdf ${n}`))
  assert.match(pages[0], /中文\nNeedle\./)
  assert.equal(pages[1], '')
  assert.match(pages[2], /^Needle2\n/)
  assert.equal(run('agy_pdf_read -demo.pdf page:1:3'), pages.join(''))
  assert.equal(run('agy_pdf_outline -demo.pdf'), pages.map((s, i) => `${i + 1}\t${Buffer.byteLength(s)}\n`).join(''))
  assert.equal(run('agy_pdf_outline -demo.pdf 1'), '')
  assert.equal(run('agy_pdf_search -demo.pdf 中文 0 0 0 5'), '1\t6\t中文\n')
  assert.equal(run("agy_pdf_search -demo.pdf 'needle.' 0 1 0 5"), '1\t7\tNeedle.\n')
  assert.equal(run("agy_pdf_search -demo.pdf '^needle' 1 1 0 5"), '1\t7\tNeedle.\n3\t7\tNeedle2\n')
  assert.match(run("agy_pdf_search -demo.pdf '^needle' 1 1 1 1"), /^1\t\d+\t中文 Needle\. *\n$/)
  assert.equal(run('agy_pdf_read -demo.pdf page:3:1; test "$?" = 1'), '')
})
