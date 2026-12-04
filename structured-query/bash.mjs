// Render bounded local Bash scripts for v2 structured queries.
import pack from "./core/pack.mjs"
import tree from "./core/list.mjs"
import search, { singleTargetSearch } from "./core/search.mjs"
import read from "./core/read.mjs"
import textRead from "./core/text-read.mjs"
import locateLite, { jsonLocator, searchLocator } from "./core/loc-lite.mjs"
import singleSearch from "./core/single-search.mjs"
import { formatId, oversized, predictFormats, renderFormats, renderJsonReaders, renderTextReaders } from "./formats/registry.mjs"
import jsonRead from "./core/json-read.mjs"

const OPS = ["search", "read", "tail", "list", "stat", "ps", "run"]
const MAX_QUERIES = 8
const MAX_SCRIPT_BYTES = 24 * 1024
const itemSchema = {
  type: "object",
  description: "One lookup. Set op, then only that op's fields.",
  properties: {
    op: { type: "string", enum: OPS, description: "search: text in files/dirs (pattern, paths, regex, ignore_case, glob, context, max_matches). read: line range (path, start, end). tail: last lines of a log (path, lines). list: directory (path, depth, glob). stat: type/size/mtime/line count (paths). ps: processes whose command line contains pattern. run: one allowlisted read-only command (argv)." },
    path: { type: "string", maxLength: 400, description: "File or directory. Relative to the client cwd, absolute, or ~/..." },
    paths: { type: "array", maxItems: 16, items: { type: "string", maxLength: 400 }, description: "search/stat: several files or directories. Default for search: ." },
    pattern: { type: "string", maxLength: 200, description: "search: text to find (literal unless regex). ps: command-line substring." },
    regex: { type: "boolean", description: "search: treat pattern as an extended regex." },
    ignore_case: { type: "boolean", description: "search: case-insensitive." },
    glob: { type: "string", maxLength: 100, description: "search/list: file name glob filter, e.g. *.py." },
    context: { type: "integer", minimum: 0, maximum: 5, description: "search: lines around each match." },
    max_matches: { type: "integer", minimum: 1, maximum: 100, description: "search: matches per file, default 20." },
    start: { type: "integer", minimum: 1, description: "read: first line, default 1." },
    end: { type: "integer", minimum: 1, description: "read: last line, default start+199; at most 400 lines per read." },
    lines: { type: "integer", minimum: 1, maximum: 300, description: "tail: line count, default 50." },
    depth: { type: "integer", minimum: 1, maximum: 4, description: "list: depth, default 1." },
    address: { type: "string", maxLength: 600, description: "read: structural address shown in the unread index; mutually exclusive with start/end." },
    fingerprint: { type: "string", description: "read: optional mtime:size fingerprint copied from the unread index." },
    format_hint: { type: "string", description: "read/search: format reported by client detection; use after an adapter-not-loaded message." },
    fields: { type: "array", items: { type: "string", enum: ["mode", "mtime", "owner"] }, description: "list: add only when permissions, date or owner are needed; use filters to narrow first." },
    type: { type: "string", enum: ["f", "d"], description: "list: regular files or directories." },
    newer: { type: "string", description: "list: modified after YYYY-MM-DD or a relative age such as 2d." },
    older: { type: "string", description: "list: modified before YYYY-MM-DD or a relative age such as 2d." },
    min_size: { type: "integer", minimum: 0, description: "list: minimum bytes." },
    max_size: { type: "integer", minimum: 0, description: "list: maximum bytes." },
    argv: { type: "array", minItems: 1, maxItems: 24, items: { type: "string", maxLength: 300 }, description: "run: command and arguments, no shell syntax. Allowed: git status|log|diff|show|blame|grep|ls-files|ls-tree|rev-parse|describe|shortlog|cat-file|show-ref (plus read-only branch/tag/remote/stash list), ls, wc, du, df, head, file, stat, which, readlink, realpath, md5sum, sha1sum, sha256sum, shasum, jq, uname, uptime, free, id, whoami, pwd, nproc, date, hostname, sort, ps, ss, lsof, systemctl status|show|cat|is-*|list-*, journalctl (no follow), docker ps|images|inspect|logs|stats --no-stream|version|info." },
  },
  required: ["op"],
}
export const querySchema = {
  type: "object",
  description: "Batched read-only lookups. Put every lookup you need now into queries; results come back together.",
  additionalProperties: false,
  properties: { queries: { type: "array", minItems: 1, maxItems: MAX_QUERIES, items: itemSchema } },
  required: ["queries"],
}

const quote = (value) => "'" + value.replaceAll("'", "'\"'\"'") + "'"
const bad = (why) => { throw new Error(`invalid structured query: ${why}`) }
const clean = (value, max, what) => {
  if (typeof value !== "string" || !value.length || value.length > max || /[\0\r\n]/.test(value)) bad(`${what} must be 1-${max} chars on one line`)
  return value
}
const int = (value, min, max, fallback, what) => {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < min || value > max) bad(`${what} must be an integer ${min}-${max}`)
  return value
}
const flag = (value, what) => {
  if (value !== undefined && typeof value !== "boolean") bad(`${what} must be boolean`)
  return value === true
}
// ~ and ~/x expand to $HOME; a leading "-" is made relative so no tool reads it as an option.
const shPath = (raw) => {
  const p = clean(raw, 400, "path")
  if (p === "~") return '"$HOME"'
  if (p.startsWith("~/")) return '"$HOME"/' + quote(p.slice(2))
  return quote(p.startsWith("-") ? "./" + p : p)
}
const shGlob = (raw) => {
  const g = clean(raw, 100, "glob")
  if (g.includes("/")) bad("glob matches file names only, without /")
  return quote(g)
}

const FIELDS = {
  search: ["pattern", "paths", "path", "regex", "ignore_case", "glob", "context", "max_matches", "format_hint"],
  read: ["path", "start", "end", "address", "fingerprint", "format_hint"],
  tail: ["path", "lines"],
  list: ["path", "depth", "glob", "fields", "type", "newer", "older", "min_size", "max_size"],
  stat: ["paths", "path"],
  ps: ["pattern"],
  run: ["argv"],
}

function pathList(q, fallback) {
  if (q.paths !== undefined && (!Array.isArray(q.paths) || !q.paths.length || q.paths.length > 16)) bad("paths must list 1-16 entries")
  const list = [...(q.paths ?? []), ...(q.path !== undefined ? [q.path] : [])]
  if (!list.length && !fallback) bad("give path or paths")
  return list.length ? list : [fallback]
}

function renderSearch(q) {
  const pattern = clean(q.pattern, 200, "pattern")
  const rawPaths = pathList(q, ".")
  const paths = rawPaths.map(shPath).join(" ")
  const regex = flag(q.regex, "regex"), nocase = flag(q.ignore_case, "ignore_case")
  const context = int(q.context, 0, 5, 0, "context"), max = int(q.max_matches, 1, 100, 20, "max_matches")
  const glob = q.glob === undefined ? "''" : shGlob(q.glob)
  return { head: `search ${pattern}`, module: "search", formats: predictFormats(rawPaths, q.format_hint), probe: `agy_probe_targets ${paths}`, body: `agy_search ${quote(pattern)} ${+regex} ${+nocase} ${context} ${max} ${glob} ${paths}` }
}

function renderRun(argv) {
  if (!Array.isArray(argv) || !argv.length || argv.length > 24) bad("argv must list 1-24 strings")
  argv.forEach((a, i) => clean(a, 300, `argv[${i}]`))
  const [cmd, sub, ...more] = argv
  const args = argv.slice(1)
  const has = (...names) => args.some((a) => names.some((n) => a === n || n.endsWith("=") && a.startsWith(n) ||
    /^-[A-Za-z]$/.test(n) && /^-[A-Za-z]+$/.test(a) && !a.startsWith("--") && a.includes(n[1])))
  const no = (why) => bad(`run: ${why}`)
  const plain = new Set(["ls", "wc", "du", "df", "head", "stat", "which", "readlink", "realpath", "md5sum", "sha1sum",
    "sha256sum", "shasum", "jq", "uname", "uptime", "free", "id", "whoami", "pwd", "nproc", "ps", "ss", "lsof"])
  let rendered = argv.map(quote)
  if (plain.has(cmd)) {
  } else if (cmd === "file") {
    if (has("-C", "--compile")) no("file -C writes a magic file")
  } else if (cmd === "date") {
    if (has("-s", "--set", "--set=")) no("date may not set the clock")
  } else if (cmd === "hostname") {
    if (args.some((a) => !/^-[fsiaAdI]$|^--(fqdn|short|ip-address|all-ip-addresses|domain)$/.test(a))) no("hostname only prints")
  } else if (cmd === "sort") {
    if (has("-o", "--output", "--output=", "--compress-program", "--compress-program=")) no("sort may not write files or run programs")
  } else if (cmd === "git") {
    const read = new Set(["status", "log", "diff", "show", "blame", "grep", "ls-files", "ls-tree", "rev-parse", "describe",
      "shortlog", "cat-file", "show-ref", "branch", "tag", "remote", "stash", "reflog", "rev-list", "merge-base", "config"])
    if (!sub || sub.startsWith("-") || !read.has(sub)) no("git subcommand not allowed; first argument must be a read-only subcommand")
    if (more.some((a) => /^--(output|exec|upload-pack|receive-pack|open-files-in-pager|ext-diff)(=|$)/.test(a) || a === "-O" || a.startsWith("-O")))
      no("git option may write files or run programs")
    if (sub === "branch" && more.some((a) => !a.startsWith("-") ? !more.includes("--list") && !more.includes("-l") && !more.includes("--contains") && !more.includes("--merged") && !more.includes("--no-merged") && !more.includes("--points-at")
        : /^(-[dDmMcCfu]|--(delete|move|copy|force|set-upstream-to|unset-upstream|edit-description|track))(=|$)/.test(a))) no("git branch: list only")
    if (sub === "tag" && !(more.includes("-l") || more.includes("--list") || more.every((a) => a.startsWith("-") && !/^-[adsfmFu]|^--(delete|annotate|sign|force|message|file)/.test(a)))) no("git tag: list only")
    if (sub === "remote" && !(more.length === 0 || ["-v", "--verbose", "show", "get-url"].includes(more[0]))) no("git remote: -v, show, get-url only")
    if (sub === "stash" && !["list", "show"].includes(more[0])) no("git stash: list or show only")
    if (sub === "reflog" && more[0] && !more[0].startsWith("-") && more[0] !== "show") no("git reflog: show only")
    if (sub === "config" && !more.some((a) => ["--get", "--get-all", "--get-regexp", "-l", "--list"].includes(a) || a.startsWith("--get"))) no("git config: --get/--list only")
    const stashShow = sub === "stash" && more[0] === "show"
    const explicitShow = stashShow || sub === "reflog" && more[0] === "show"
    const history = ["log", "show", "rev-list", "reflog", "shortlog"].includes(sub)
    const patch = ["diff", "log", "show", "reflog"].includes(sub) || stashShow
    const noTextconv = patch || sub === "blame" || sub === "grep"
    const tail = explicitShow ? more.slice(1) : more
    const optionEnd = tail.indexOf("--")
    const options = optionEnd < 0 ? tail : tail.slice(0, optionEnd)
    const matches = (option, flag) => option.startsWith("--") && option.length > 2 && flag.startsWith(option)
    for (const [i, arg] of options.entries()) {
      const eq = arg.indexOf("=")
      const option = eq < 0 ? arg : arg.slice(0, eq)
      if ((patch && matches(option, "--ext-diff")) || (noTextconv && matches(option, "--textconv")))
        no("git diff helpers may run external programs")
      if (matches(option, "--show-signature")) no("git signature verification may run external programs")
      if (history && ["--format", "--pretty"].some((flag) => matches(option, flag))) {
        const value = eq < 0 ? options[i + 1] : arg.slice(eq + 1)
        if (value?.includes("%G")) no("git signature formats may run external programs")
        // A repository-defined pretty alias could expand to a signature format.
        if (value && (eq >= 0 || !value.startsWith("-")) &&
            !/^(?:oneline|short|medium|full|fuller|reference|email|mboxrd|raw)$/.test(value) &&
            !/^(?:t?format:|.*%)/s.test(value)) no("git pretty format must be built-in or explicit")
      }
    }
    rendered = ["git", "--no-pager", ...(history ? ["-c", "format.pretty=medium"] : []), quote(sub),
      ...(explicitShow ? ["show"] : []), ...(patch ? ["--no-ext-diff"] : []), ...(noTextconv ? ["--no-textconv"] : []),
      ...(history ? ["--no-show-signature"] : []), ...tail.map(quote)]
  } else if (cmd === "systemctl") {
    const ok = /^(status|show|cat|is-active|is-enabled|is-failed|list-units|list-unit-files|list-timers|list-sockets|list-dependencies)$/
    const verb = args.find((a) => !a.startsWith("-"))
    if (!verb || !ok.test(verb)) no("systemctl: status/show/cat/is-*/list-* only")
    rendered.push("--no-pager")
  } else if (cmd === "journalctl") {
    if (has("-f", "--follow", "--rotate", "--flush", "--sync", "--relinquish-var", "--smart-relinquish-var", "--setup-keys", "--update-catalog") ||
        args.some((a) => a.startsWith("--vacuum"))) no("journalctl: no follow or maintenance")
    rendered.push("--no-pager")
  } else if (cmd === "docker") {
    if (!/^(ps|images|inspect|logs|stats|version|info|top|port|diff)$/.test(sub ?? "")) no("docker: ps/images/inspect/logs/stats/version/info/top/port/diff only")
    if (sub === "logs" && has("-f", "--follow")) no("docker logs: no follow")
    if (sub === "stats" && !more.includes("--no-stream")) no("docker stats needs --no-stream")
  } else no(`command ${JSON.stringify(cmd)} is not in the read-only allowlist`)
  return { head: `run ${argv.join(" ")}`, body: `${rendered.join(" ")} </dev/null | cut -c1-2000` }
}

function renderOne(q) {
  if (!q || typeof q !== "object" || Array.isArray(q)) bad("each query must be an object")
  const fields = FIELDS[q.op]
  if (!fields) bad(`op must be one of ${OPS.join(", ")}`)
  const extra = Object.keys(q).filter((k) => k !== "op" && !fields.includes(k))
  if (extra.length) bad(`${q.op} does not take ${extra.join(", ")}`)
  if (q.format_hint !== undefined && !formatId(q.format_hint)) bad("unknown format_hint")
  switch (q.op) {
    case "search": return renderSearch(q)
    case "read": {
      const p = shPath(q.path), legacy = q.address === undefined
      if (!legacy && (q.start !== undefined || q.end !== undefined)) bad("address and start/end are mutually exclusive")
      const start = int(q.start, 1, 1e9, 1, "start"), end = int(q.end, start, start + 399, start + 199, "end (at most 400 lines from start)")
      const address = legacy ? `${start}:${end}` : clean(q.address, 600, "address")
      const fingerprint = q.fingerprint === undefined ? "" : clean(q.fingerprint, 40, "fingerprint")
      if (fingerprint && !/^-?\d+:\d+$/.test(fingerprint)) bad("fingerprint must be mtime:size")
      return { head: `read ${q.path}:${legacy ? `${start}-${end}` : address}`, module: "read", formats: predictFormats([q.path], q.format_hint), probe: `agy_probe_targets ${p}`, body: `agy_block_read ${p} ${quote(address)} ${quote(fingerprint)} ${+legacy}` }
    }
    case "tail": {
      const p = shPath(q.path), n = int(q.lines, 1, 300, 50, "lines")
      return { head: `tail ${q.path} (${n})`, body: `if [ -f ${p} ]; then tail -n ${n} < ${p} | cut -c1-1000; else echo "not a regular file: "${p}; fi` }
    }
    case "list": {
      const p = q.path === undefined ? "." : shPath(q.path), depth = int(q.depth, 1, 4, 1, "depth")
      const glob = q.glob === undefined ? "''" : shGlob(q.glob)
      const date = (s) => {
        if (s === undefined) return "''"
        if (typeof s !== "string" || !/^(?:\d{4}-\d{2}-\d{2}|\d{1,4}[dhw])$/.test(s)) bad("list date must be YYYY-MM-DD or a relative age such as 2d")
        return quote(s)
      }
      if (q.fields !== undefined && (!Array.isArray(q.fields) || q.fields.length > 3 || q.fields.some((f) => !["mode", "mtime", "owner"].includes(f)))) bad("invalid list fields")
      if (q.type !== undefined && !["f", "d"].includes(q.type)) bad("list type must be f or d")
      const min = int(q.min_size, 0, Number.MAX_SAFE_INTEGER, -1, "min_size")
      const max = int(q.max_size, Math.max(0, min), Number.MAX_SAFE_INTEGER, -1, "max_size")
      return { head: `list ${q.path ?? "."}${depth > 1 ? ` depth ${depth}` : ""}${q.glob ? ` ${q.glob}` : ""}`, module: "list", body: `agy_list ${p} ${depth} ${glob} ${quote((q.fields ?? []).join(" "))} ${quote(q.type ?? "")} ${date(q.newer)} ${date(q.older)} ${min} ${max}` }
    }
    case "stat": {
      const list = pathList(q).map(shPath)
      return { head: `stat ${pathList(q).join(" ")}`, body: list.map((p) => `{ ls -ld ${p} && if [ -f ${p} ]; then printf '  lines: %s\\n' "$(wc -l < ${p} | tr -d ' ')"; fi; }`).join("; ") }
    }
    case "ps": {
      const pattern = q.pattern === undefined ? "" : clean(q.pattern, 200, "pattern")
      // Skips this query's own shells: their command lines carry the marker.
      return { head: `ps ${pattern}`, body: `{ ps -ww -eo pid,ppid,etime,pcpu,pmem,args 2>/dev/null || ps -ef; } | AGY_PS=${quote(pattern)} awk -v self=$$ 'NR==1{print;next} $1!=self && index($0,"cc-query-evidence")==0 && index($0,ENVIRON["AGY_PS"])' | cut -c1-300 | head -n 60` }
    }
    case "run": return renderRun(q.argv)
  }
}

export function generateScript(q) {
  const keys = q && typeof q === "object" && !Array.isArray(q) ? Object.keys(q) : []
  if (!q || keys.some((k) => !["queries", "maxBytes", "maxChars"].includes(k)) || !Array.isArray(q.queries) || !q.queries.length || q.queries.length > MAX_QUERIES) bad(`queries must list 1-${MAX_QUERIES} lookups`)
  const bytes = int(q.maxBytes, 512, 262144, 9888, "maxBytes")
  const chars = int(q.maxChars, 512, 262144, 8000, "maxChars")
  const limits = `BYTE_LIMIT=${bytes} CHAR_LIMIT=${chars}`
  const parts = q.queries.map(renderOne)
  const n = parts.length
  const short = (s) => s.length > 100 ? s.slice(0, 97) + "..." : s
  const first = q.queries[0]
  const textKind = first.op === "read" && first.format_hint === undefined && first.address === undefined &&
    (/\.(?:md|markdown|mdx)$/i.test(first.path) ? "markdown" : /\.(?:py|js|mjs|ts|sh|go|rs|c|h|cpp|java|rb|php)$/.test(first.path) ? "source" : false)
  if (n === 1 && textKind) {
    const h = quote(`=== [1/1] ${short(parts[0].head)} ===`)
    const start = first.start ?? 1, end = first.end ?? start + 199
    const command = ["# cc-query-evidence:v2", "export LC_ALL=C", limits, textRead, `header=${h}; printf '%s\\n' "$header"`,
      `R ${shPath(first.path)} ${textKind} ${start} ${end} ${quote(first.fingerprint ?? "")}`, "exit 0"].join("\n")
    const input = { command }
    return input.command
  }
  if (n === 1 && first.op === "read" && first.address !== undefined && !/^[1-9]\d*(?::[1-9]\d*)?$/.test(first.address) && parts[0].formats.length === 1 && parts[0].formats[0] === "json" && /\.json$/i.test(first.path)) {
    const h = quote(`=== [1/1] ${short(parts[0].head)} ===`)
    const command = ["# cc-query-evidence:v2", "export LC_ALL=C", limits, jsonLocator(), renderJsonReaders(), jsonRead,
      `header=${h}; printf '%s\\n' "$header"`, `J ${shPath(first.path)} ${quote(first.address)} ${quote(first.fingerprint ?? "")}`, "exit 0"].join("\n")
    const input = { command }
    return input.command
  }
  const wanted = new Set(), downgraded = new Set()
  // The shared fragments contain only Bash and awk, not indentation-sensitive heredocs.
  const compactCore = (s) => s.replace(/^\s*#[^\n]*\n/gm, "").replace(/^[ \t]+/gm, "").replace(/\n{2,}/g, "\n")
  if (n === 1 && first.op === "search" && !first.paths && !parts[0].formats.length) {
    const header = quote(`=== [1/1] ${short(parts[0].head)} ===\n`)
    const command = ["# cc-query-evidence:v2", "export LC_ALL=C", limits, singleSearch, searchLocator(first.path), compactCore(singleTargetSearch(first)),
      `qid=1; H=${header}; ${parts[0].body}; agy_emit`, "exit 0"].join("\n")
    const input = { command }
    return input.command
  }
  const build = () => {
    const active = (name) => parts.some((p, i) => p.module === name && !downgraded.has(i))
    const structured = q.queries.some((item, i) => item.op === "read" && item.address !== undefined && !downgraded.has(i))
    const lite = !structured && !downgraded.size && !q.queries.some((item) => item.format_hint !== undefined || item.op === "search" && (item.paths || wanted.size)) && !parts.some((p) => p.formats?.some((id) => oversized.has(id)))
    return [
      "# cc-query-evidence:v2", "export LC_ALL=C", limits, compactCore(pack({ search: active("search"), capture: parts.some((p) => !p.module) })), `batch_n=${n}`,
      ...(parts.some((p) => p.probe) ? [lite ? [locateLite, ...(active("read") ? [renderTextReaders()] : [])].join("\n") : renderFormats(wanted, { read: active("read"), structured, deferred: downgraded.size > 0 })] : []),
      ...(active("list") ? [compactCore(tree)] : active("read") ? [tree.split("\n").find((line) => line.startsWith("agy_stat()"))] : []),
      ...(active("search") ? [compactCore(search)] : []),
      ...(active("read") ? [compactCore(read)] : []),
      ...parts.map((p, i) => `agy_q${i + 1}() { ${downgraded.has(i) ? p.probe || "agy_meta '脚本超过客户端上限；请单独重查。'" : p.body}; }`),
      ...parts.map((p, i) => `qid=${i + 1}; heads[qid]=${quote(`=== [${i + 1}/${n}] ${short(p.head)} ===`)}; ${p.module || downgraded.has(i) ? "" : "agy_capture "}agy_q${i + 1}`),
      "agy_emit", "exit 0",
    ].join("\n")
  }
  for (const [i, p] of parts.entries()) {
    for (const id of p.formats ?? []) {
      if (oversized.has(id) || wanted.has(id)) continue
      wanted.add(id)
      if (Buffer.byteLength(build()) > MAX_SCRIPT_BYTES) { wanted.delete(id); downgraded.add(i) }
    }
  }
  const removal = parts.map((p, i) => ({p, i})).filter(({p}) => p.module).reverse()
  for (const {i} of removal) {
    if (Buffer.byteLength(build()) <= MAX_SCRIPT_BYTES) break
    downgraded.add(i)
    for (const id of wanted) if (!parts.some((p, j) => !downgraded.has(j) && p.formats?.includes(id))) wanted.delete(id)
    if (Buffer.byteLength(build()) > MAX_SCRIPT_BYTES) parts[i].probe = undefined
  }
  const input = { command: build() }
  if (Buffer.byteLength(input.command) > MAX_SCRIPT_BYTES) bad("generated script exceeds client size limit; split this batch")
  return input.command
}

