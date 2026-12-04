import probe from "../core/probe.mjs"
import text from "./text.mjs"
import binary from "./binary.mjs"
import archive from "./archive.mjs"
import csv from "./csv.mjs"
import html from "./html.mjs"
import ipynb from "./ipynb.mjs"
import json from "./json.mjs"
import jsonl from "./jsonl.mjs"
import log from "./log.mjs"
import minified from "./minified.mjs"
import parquet from "./parquet.mjs"
import pdf from "./pdf.mjs"
import sqlite from "./sqlite.mjs"
import xml from "./xml.mjs"

const adapters = [ipynb, jsonl, json, html, xml, csv, log, archive, sqlite, parquet, pdf, minified, binary, text]
const aliases = Object.freeze({ ndjson: "jsonl", htm: "html", xhtml: "html", tsv: "csv", zip: "archive", tgz: "archive", gz: "archive", tar: "archive", gzip: "archive", jar: "archive", db: "sqlite", sqlite3: "sqlite", elf: "binary", svg: "xml", plist: "xml", "minified-text": "minified" })
export function formatId(name) {
  if (typeof name !== "string") return undefined
  const id = Object.hasOwn(aliases, name) ? aliases[name] : name
  return adapters.some((a) => a.id === id) ? id : undefined
}
export function predictFormats(paths, hint) {
  return [...new Set([formatId(hint), ...paths.map((p) => formatId(p.split(".").at(-1).toLowerCase()))].filter(Boolean))]
}

const compactable = new Set(["html", "xml", "minified", "log", "csv", "jsonl"])
export const oversized = new Set(adapters.filter(({ id, shell }) => compactable.has(id) && Buffer.byteLength(shell) > 8 * 1024).map(({ id }) => id))
export function renderJsonReaders() {
  const s = json.shell
  return s.slice(s.indexOf('_agy_json_jq()'), s.indexOf('\nagy_json_search()')) + '\n' + s.slice(s.indexOf('\nagy_json_read()'))
}

export function renderTextReaders() {
  const s = text.shell
  return s.slice(s.indexOf("agy_text_outline()"), s.indexOf("\nagy_text_search()")) + "\n" + s.slice(s.indexOf("agy_text_read()"))
}

export function renderFormats(requested = new Set(), { read = true, structured = read, deferred = true } = {}) {
  const selected = adapters.filter(({ id }) => id === "text" || id === "binary" || requested.has(id))
  // Use declared source boundaries, never fold whitespace inside awk/jq/Python bodies.
  const compact = (s) => s.split('\n').filter((line) => !/^\s*#(?: |$)/.test(line)).join('\n').trim()
  const fragment = ({ id, shell }) => {
    if (id === "binary") return shell.split("\nagy_binary_outline")[0]
    if (!read && id === "text") return shell.split("\nagy_text_outline")[0]
    // In legacy line reads and literal searches only detect is called. Include
    // detector dependencies for modules that implement a separate prefix probe.
    if (!structured && id !== "text") {
      const last = { ipynb: "agy_ipynb_outline", jsonl: "agy_jsonl_outline", json: "_agy_json_jq", html: "_agy_html_awk", xml: "agy_xml_scan", archive: "agy_archive_is_zip", pdf: "agy_pdf_outline", minified: "_agy_m", log: "agy_log_outline", sqlite: "agy_sqlite_cli", parquet: "agy_parquet_py" }[id]
      const end = last ? shell.indexOf(`\n${last}()`) : -1
      return end < 0 ? shell : shell.slice(0, end)
    }
    if (["json", "text", "jsonl", "html", "ipynb", "pdf", "minified", "log", "sqlite"].includes(id)) {
      const search = shell.indexOf(`\nagy_${id}_search()`)
      const next = shell.indexOf(`\nagy_${id}_read()`, search)
      if (search !== -1 && next !== -1) shell = shell.slice(0, search) + shell.slice(next)
    }
    return shell
  }
  const common = String.raw`
agy_probe_targets() {
  local probe_only=1 p i=0
  for p in "$@"; do i=$((i+1)); agy_loc "$p" "$i"; done
  agy_meta '本批脚本达到大小上限，只返回定位；请单独重查。'
}
agy_loc() {
  local p="$1" slot="$2" hint mime bytes lines max_line utf8 mime_binary magic stats binary controls
  local spec= id format address tools tool missing= rc=0 cap=$CHAR_LIMIT
  agy_probe "$p"
  for id in $agy_format_adapters; do
    if spec=$(agy_"$id"_detect "$p" "$hint" "$mime" "$bytes" "$lines" "$max_line" "$utf8" "$cap"); then
      IFS=$'\t' read -r format address tools <<< "$spec"
      break
    fi
  done
  # Until specialized adapters land, identify known non-text formats without
  # reading them, and require jq for JSON targets without changing v2 output.
  if [ -z "$format" ]; then
    format="$hint"
    case "$hint" in
      json|jsonl|ipynb) address=jsonpath; tools=jq;;
      gzip|zip|bzip2|xz|zstd|tar) address=member;;
      sqlite|pdf|parquet|elf|binary) address=offset;;
      *) address=none;;
    esac
  fi
  local wanted="$hint" fallback=
  case "$hint" in gzip|zip|tar|bzip2|xz|zstd) wanted=archive;; elf) wanted=binary;; tsv) wanted=csv;; esac
  if [ "$format" = minified-text ]; then wanted=minified; fi
  if [ -n "$spec" ]; then selected=$id; else selected=; fi
  case " $agy_oversized " in
    *" $wanted "*) if [ "$selected" != "$wanted" ]; then fallback=' adapter=fallback-text'; selected=text; address=line; fi;;
  esac
  printf -v location 'loc[%s] format=%s bytes=%s lines=%s max=%s utf8=%s addr=%s%s' "$slot" "$format" "$bytes" "$lines" "$max_line" "$utf8" "$address" "$fallback"
  agy_meta "$location"
  if [ -n "$tools" ]; then
    local -a needed
    IFS=, read -ra needed <<< "$tools"
    for tool in "\${needed[@]}"; do
      if ! command -v "$tool" >/dev/null 2>&1; then
        missing="$missing $tool"
      fi
    done
    if [ "$missing:$hint:$3" = " jq:json:1" ]; then kind=json; agy_meta "jq unavailable; reading text lines"; return 0; fi
    case "$missing" in
      ' jq') agy_meta 'error: jq is missing on the client machine; install: apt install jq / brew install jq / Windows: winget install jqlang.jq';;
      ?*) agy_meta "error: missing tool(s) on the client machine:$missing; install there and retry";;
    esac
    if [ -n "$missing" ]; then return 2; fi
  fi
  kind=$hint
  case "$wanted" in
    json|jsonl|ipynb|csv|sqlite|parquet|pdf|archive|log)
      if [ "$selected" != "$wanted" ] && [ "$probe_only" != 1 ]; then
        agy_meta "format=$format 适配器未加载；请保持原参数并添加 format_hint=$format 后重查。"
        return 2
      fi;;
  esac
  case "$hint" in
    directory) rc=3;; missing|unreadable) rc=4;;
    gzip|zip|bzip2|xz|zstd|tar|sqlite|pdf|parquet|elf|binary) rc=1;;
  esac
  return "$rc"
}
`.trim().replaceAll('\\${', '${')
  const locate = deferred ? common : common.slice(common.indexOf("agy_loc()"))
  return [compact(probe), ...selected.map((a) => compact(fragment(a))), `agy_format_adapters='${selected.map(({ id }) => id).join(" ")}'`, `agy_oversized='${[...oversized].join(" ")}'`, compact(locate)].join("\n")
}
