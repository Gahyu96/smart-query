import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { querySchema } from "../structured-query/bash.mjs"
import { formatId } from "../structured-query/formats/registry.mjs"
import { checkRun } from "./run-policy.mjs"

const DEFAULT_DENY_PATHS = ["~/.ssh", "~/.aws", "~/.gnupg"]
const DEFAULT_DENY_NAMES = ["*.pem", "id_*", ".env*"]
const SCAN_ENTRIES = 20_000
const SCAN_MS = 500
const WINDOWS = process.platform === "win32"
const schema = querySchema
const fields = {
  read: "path start end address fingerprint format_hint",
  search: "pattern paths path regex ignore_case glob context max_matches format_hint",
  list: "path depth glob fields type newer older min_size max_size",
  tail: "path lines", stat: "path paths", ps: "pattern", run: "argv",
}
const required = { read: ["path"], search: ["pattern"], tail: ["path"], run: ["argv"] }
const bad = (msg) => { throw new Error(msg) }
const object = (value) => !!value && typeof value === "object" && !Array.isArray(value)

export function checkBatch(args) {
  const spec = schema.properties.queries
  if (!object(args) || Object.keys(args).some((key) => !["queries", "cwd", "max_bytes", "max_chars"].includes(key)) || !Object.hasOwn(args, "queries") ||
      !Array.isArray(args.queries) || args.queries.length < spec.minItems || args.queries.length > spec.maxItems) {
    bad(`expected only queries (an array of ${spec.minItems}–${spec.maxItems} items)`)
  }
}

function matches(value, spec) {
  if (spec.enum && !spec.enum.includes(value)) return false
  if (spec.type === "string") return typeof value === "string" && value.length >= (spec.minLength ?? 1) &&
    value.length <= (spec.maxLength ?? 600) && !/[\0\r\n]/.test(value)
  if (spec.type === "integer") return Number.isSafeInteger(value) && value >= (spec.minimum ?? -Infinity) && value <= (spec.maximum ?? Infinity)
  if (spec.type === "boolean") return typeof value === "boolean"
  if (spec.type === "array") return Array.isArray(value) && value.length >= (spec.minItems ?? 1) &&
    value.length <= (spec.maxItems ?? 16) && value.every((item) => matches(item, spec.items))
  return true
}

export function checkItem(q, policy) {
  const item = schema.properties.queries.items
  if (!object(q) || !item.properties.op.enum.includes(q.op) || !Object.hasOwn(fields, q.op)) bad("unknown op")
  const allowed = fields[q.op].split(" ")
  for (const [key, value] of Object.entries(q)) {
    if (key === "op") continue
    if (!allowed.includes(key)) bad("unknown field for this op")
    if (!matches(value, item.properties[key])) bad(`invalid ${key}`)
  }
  for (const key of required[q.op] ?? []) if (!Object.hasOwn(q, key)) bad(`missing ${key}`)
  if (q.op === "read") {
    if (q.address && (q.start !== undefined || q.end !== undefined)) bad("address and start/end are mutually exclusive")
    if ((q.start ?? 1) > 1e9 || (q.end !== undefined && (q.end < (q.start ?? 1) || q.end > (q.start ?? 1) + 399))) bad("invalid read range")
    if (q.fingerprint && !/^-?\d+:\d+$/.test(q.fingerprint)) bad("invalid fingerprint")
  }
  if (q.format_hint && !formatId(q.format_hint)) bad("unknown format_hint")
  if (q.glob?.includes("/")) bad("glob must match file names only")
  if (q.fields?.length > 3 || (q.max_size !== undefined && q.min_size > q.max_size)) bad("invalid list filter")
  for (const date of [q.newer, q.older]) if (date !== undefined && !/^(?:\d{4}-\d{2}-\d{2}|\d{1,4}[dhw])$/.test(date)) bad("invalid list date")
  const paths = [...(q.paths ?? []), ...(q.path === undefined ? [] : [q.path])]
  if (!paths.length && (q.op === "list" || q.op === "search")) paths.push(".")
  if (!paths.length && q.op === "stat") bad("missing path or paths")
  for (const name of paths) {
    const target = policy.target(name)
    if (q.op === "search" || q.op === "list") policy.scan(target, q.op === "list" ? q.depth ?? 1 : Infinity)
  }
  if (q.op === "ps" && !policy.allowHostTools) bad("host observation tools are disabled")
  if (q.op === "run") return { ...q, argv: checkRun(q.argv, policy) }
  return q
}

function below(root, file) {
  const rel = path.relative(root, file)
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep))
}
const real = (name) => fs.realpathSync.native(name)
// Resolve aliases such as /tmp before containment checks, while retaining the
// last path component's lexical name for the deny rules.
function canonicalPrefix(name) {
  try { return real(name) } catch (error) {
    const parent = path.dirname(name)
    if (error.code !== "ENOENT" || parent === name) throw error
    return path.join(canonicalPrefix(parent), path.basename(name))
  }
}
const glob = (pattern) => new RegExp("^" + pattern.split("*").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i")

export function gitWindowsPath(bash) {
  const p = path.win32
  const bin = p.dirname(bash)
  const parent = p.dirname(bin)
  const root = p.basename(parent).toLowerCase() === "usr" ? p.dirname(parent) : parent
  return [...new Set([p.join(root, "usr", "bin"), p.join(root, "mingw64", "bin"), bin])]
}

export function limitValue(key, raw) {
  const n = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw
  if (!Number.isInteger(n) || n < 512 || n > 262144) bad(`${key} must be an integer in [512, 262144]`)
  return n
}

export function loadPolicy(env = process.env, launchCwd = process.cwd(), cli = {}) {
  const config = cli.config ?? (env.SMART_QUERY_CONFIG || env.AGY_QUERY_CONFIG)
  const cfg = config ? JSON.parse(fs.readFileSync(config, "utf8")) : {}
  if (!object(cfg)) bad("expected a JSON config object")
  for (const key of Object.keys(cfg)) if (!["cwd", "bash", "allowRoots", "denyPaths", "denyNames", "allowHostTools", "path", "maxBytes", "maxChars"].includes(key)) bad("unknown query policy setting")
  if (cfg.allowHostTools !== undefined && typeof cfg.allowHostTools !== "boolean") bad("allowHostTools must be boolean")
  const get = (key, flag, variable) => {
    if (cli[flag] !== undefined) return limitValue(flag, cli[flag])
    if (env[variable] !== undefined) return limitValue(variable, env[variable])
    if (cfg[key] !== undefined) {
      if (typeof cfg[key] !== "number") bad(`${key} must be an integer`)
      return limitValue(key, cfg[key])
    }
  }
  const b = get("maxBytes", "max-bytes", "SMART_QUERY_MAX_BYTES")
  const c = get("maxChars", "max-chars", "SMART_QUERY_MAX_CHARS")
  const maxBytes = limitValue("derived maxBytes", b ?? Math.max(9888, (c ?? 0) * 4))
  const maxChars = c ?? b ?? 8000
  const homeSetting = env.HOME || os.homedir()
  const home = path.resolve(WINDOWS ? homeSetting.replace(/^\/([a-z])(?=\/|$)/i, "$1:/") : homeSetting)
  const expand = (value) => value === "~" ? home : value.startsWith("~/") ? path.join(home, value.slice(2)) : value
  const local = (value) => {
    if (typeof value !== "string" || !path.isAbsolute(expand(value))) bad("policy paths must be absolute")
    return path.resolve(expand(value))
  }
  const names = (value, fallback) => {
    if (value === undefined) return fallback
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v)) bad("policy lists must contain strings")
    return value
  }
  const cwd = real(cfg.cwd === undefined ? launchCwd : local(cfg.cwd))
  const roots = [cwd, ...names(cfg.allowRoots, []).map((p) => real(local(p)))]
  const denied = [...DEFAULT_DENY_PATHS, ...names(cfg.denyPaths, [])].flatMap((p) => {
    const abs = local(p)
    return [abs, canonicalPrefix(abs)]
  })
  const namePatterns = [...new Set([...DEFAULT_DENY_NAMES, ...names(cfg.denyNames, [])])]
  if (namePatterns.some((p) => /[/\\\0\r\n]/.test(p))) bad("denyNames must be basename patterns")
  const denyNames = namePatterns.map(glob)
  const nameDenied = (file) => file.split(path.sep).some((part) => denyNames.some((rx) => rx.test(part)))
  const bash = cfg.bash === undefined ? (WINDOWS ? bad("set bash in SMART_QUERY_CONFIG to the absolute Git Bash executable") : "/bin/bash") : local(cfg.bash)
  const checkDenied = (file) => {
    if (denied.some((root) => below(root.toLowerCase(), file.toLowerCase())) || nameDenied(file)) bad("path denied by local policy")
  }
  const safe = (file) => {
    if (!roots.some((root) => below(root, file))) bad("path outside allowed roots")
    checkDenied(file)
  }
  const validate = (absolute) => {
    checkDenied(absolute)
    checkDenied(path.join(canonicalPrefix(path.dirname(absolute)), path.basename(absolute)))
    const resolved = canonicalPrefix(absolute)
    safe(resolved)
    return resolved
  }
  const forCwd = (cwd) => {
  const target = (name) => {
    if (/[\0\r\n]/.test(name) || name.split("/").includes("..")) bad("ambiguous path or parent traversal")
    if (WINDOWS) {
      // Git Bash supports /c/foo and C:/foo. Never treat /usr/... as a native drive path.
      name = name.replace(/^\/([a-z])(?=\/|$)/i, "$1:/").replace(/^([A-Za-z]:)\/\//, "$1/")
      if (/\\/.test(name) || name.startsWith("/") || /^[A-Za-z]:(?!\/)/.test(name) ||
          name.replace(/^[A-Za-z]:\//, "").split("/").some((p) => p !== "." && /[:*?<>|"\x00-\x1F]|[ .]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) bad("ambiguous Git Bash path")
    }
    // Preflight only: a concurrent local writer can still replace the path before Bash opens it.
    const abs = validate(path.resolve(cwd, expand(name)))
    let file
    try { file = real(abs) } catch (e) { if (e.code !== "ENOENT") throw e; bad("path not found; check the path or use its parent") }
    safe(file)
    const st = fs.statSync(file)
    if (!st.isFile() && !st.isDirectory()) bad("path is not a regular file or directory")
    return { file, directory: st.isDirectory() }
  }
  const scan = ({ file, directory }, depth) => {
    if (!directory) return
    const stop = performance.now() + SCAN_MS
    let count = 0
    const walk = (dir, remaining) => {
      const stream = fs.opendirSync(dir)
      try {
        for (let node; (node = stream.readSync());) {
          if (++count > SCAN_ENTRIES || performance.now() > stop) return false
          const child = path.join(dir, node.name)
          safe(child)
          if (node.isSymbolicLink()) {
            safe(real(child))
            // Some recursive backends honor link-following configuration.
            bad("recursive target contains a symbolic link; query a specific file or subdirectory")
          } else if (node.isDirectory()) {
            if (remaining > 1 && !walk(child, remaining - 1)) return false
          } else if (!node.isFile()) bad("directory contains a special file")
        }
        return true
      } finally { stream.closeSync() }
    }
    if (!walk(file, depth)) bad("directory exceeds precheck limits; narrow the directory")
  }
  const git = () => {
    // Do not discover a parent repo or follow a worktree's gitdir pointer.
    const dotGit = target(".git")
    if (!dotGit.directory || dotGit.file !== path.join(cwd, ".git")) bad("run git requires a local .git directory in cwd")
    const cfg = target(".git/config")
    if (cfg.directory || cfg.file !== path.join(dotGit.file, "config") || fs.statSync(cfg.file).size > 64 * 1024) bad("unsupported local git config")
    const lines = fs.readFileSync(cfg.file, "utf8").split(/\r?\n/).map((line) => line.trim())
    if (lines.some((line) => line.startsWith("[") ? !/^\[(?:core|user|remote "[^"\\]+"|branch "[^"\\]+"|diff(?: "[^"\\]+")?|init)\]$/i.test(line) :
      /^(?:worktree|attributesfile|alternaterefscommand|sshcommand|gitproxy|recurseSubmodules)\s*(?:=|$)/i.test(line))) bad("run git supports only basic local repository config")
    for (const name of ["commondir", "objects/info/alternates", "objects/info/http-alternates"]) {
      if (fs.lstatSync(path.join(dotGit.file, name), { throwIfNoEntry: false })) bad("run git cannot use alternate repository metadata")
    }
  }
  const gitPath = (name) => {
    if (path.isAbsolute(name) || name.split("/").includes("..")) bad("git path must be inside the repository")
    validate(path.resolve(cwd, name))
  }
  const escapeGlob = (value) => value.replace(/[?\[\]\\]/g, "\\$&")
  const basenameGlob = (value) => value.replace(/\*+/g, "*").split("*").map(escapeGlob).join("*")
  const gitExcludes = () => [
    ...namePatterns.flatMap((p) => [`**/${basenameGlob(p)}`, `**/${basenameGlob(p)}/**`]),
    ...denied.filter((p) => p !== cwd && below(cwd, p)).flatMap((p) => {
      const rel = path.relative(cwd, p).split(path.sep).join("/")
      const literal = escapeGlob(rel).replaceAll("*", "\\*")
      return [literal, `${literal}/**`]
    }),
  ].map((pattern) => `:(exclude,icase,glob)${pattern}`)
  return { cwd, target, scan, git, gitPath, gitExcludes, allowHostTools: cfg.allowHostTools === true }
  }
  const defaults = WINDOWS ? gitWindowsPath(bash) :
    ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/opt/homebrew/bin"]
  const bins = names(cfg.path, defaults).map(local)
  if (!bins.length || bins.some((p) => p.includes(path.delimiter))) bad("invalid trusted executable path")
  const shellEnv = { PATH: bins.join(path.delimiter), HOME: WINDOWS ? home.replaceAll("\\", "/") : home,
    LANG: "C", LC_ALL: "C", TMPDIR: os.tmpdir() }
  if (WINDOWS) for (const key of ["SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "PATHEXT", "MSYSTEM", "SystemDrive"]) if (env[key]) shellEnv[key] = env[key]
  safe(cwd)
  return {
    maxBytes, maxChars,
    forRequest(requested) {
      if (requested === undefined) return { ...forCwd(cwd), bash, shellEnv, note: "Note: request cwd not supplied; using MCP default cwd.\n" }
      try {
        if (typeof requested !== "string" || /[\0\r\n]/.test(requested)) bad("expected an absolute directory path")
        const candidate = WINDOWS ? requested.replace(/^\/([a-z])(?=\/|$)/i, "$1:/") : requested
        if (WINDOWS ? !/^[a-z]:[\\/]/i.test(candidate) : !path.isAbsolute(candidate)) bad("expected an absolute directory path")
        const resolved = validate(path.resolve(candidate))
        if (!fs.statSync(resolved).isDirectory()) bad("cwd must be a directory")
        return { ...forCwd(resolved), bash, shellEnv, note: "" }
      } catch (error) {
        bad(`request cwd rejected: ${error.code ?? error.message}`)
      }
    },
  }
}
