// Fail closed on unaudited flags, including indirect file inputs and write/exec aliases.
const noArgs = new Set(["uname", "uptime", "free", "id", "whoami", "pwd", "nproc", "date", "hostname", "ps", "ss", "lsof"])
const fileArgs = new Set(["ls", "wc", "du", "df", "head", "file", "stat", "readlink", "realpath", "md5sum", "sha1sum", "sha256sum", "shasum", "sort"])
const gitVerbs = new Set(["status", "log", "diff", "show", "blame", "grep", "ls-files", "ls-tree", "rev-parse", "describe", "shortlog", "cat-file", "show-ref", "branch", "tag", "remote", "stash", "reflog", "rev-list", "merge-base", "config"])
const scanVerbs = new Set(["du", "ls"])
const hostVerbs = new Set(["docker", "systemctl", "journalctl", "ps", "ss", "lsof"])
const simple = (s) => /^[a-zA-Z0-9_.@/+~:=^-]+$/.test(s)
const revision = /^(?:HEAD|[a-f0-9]{7,64})(?:[~^]\d*)?$/i
const revisionRange = /^[a-zA-Z0-9_-]+(?:[./][a-zA-Z0-9_-]+)*(?:[~^]\d*)?\.{2,3}[a-zA-Z0-9_-]+(?:[./][a-zA-Z0-9_-]+)*(?:[~^]\d*)?$/
const scopedGit = new Set(["grep", "show", "diff", "log"])
const gitPathCommands = new Set(["grep", "show", "diff", "log", "blame", "ls-files"])
const unit = (s) => /^[a-zA-Z0-9_.@:-]+$/.test(s) && !s.startsWith("-")

export function checkRun(argv, policy) {
  const reject = () => { throw new Error("run command or option is not in the local read-only allowlist") }
  if (argv.some((arg) => /[;&|<>`$(){}!\\*?\[\]\u0000-\u001f]/.test(arg))) reject()
  const [cmd, ...args] = argv
  if (hostVerbs.has(cmd) && !policy.allowHostTools) throw new Error("host observation tools are disabled")
  const [sub, ...rest] = args
  if (noArgs.has(cmd)) {
    const flags = { uname: /^-[asnrvmpio]+$/, id: /^-[ugGnrz]+$/, free: /^-[bhkmgtw]+$/, hostname: /^-[fsiaAdI]$/ }[cmd]
    if (args.length && (!flags || !args.every((arg) => flags.test(arg)))) reject()
  } else if (fileArgs.has(cmd)) {
    const flags = { ls: /^-[alhAtrSd1]+$/, wc: /^-[lcmwL]+$/, du: /^-[ashkx]+$/, df: /^-[hPTik]+$/, head: /^-\d{1,4}$/, file: /^-[bi]+$/, sort: /^-[unrf]+$/ }[cmd]
    const paths = []
    for (const arg of args) {
      if (arg.startsWith("-")) { if (!flags?.test(arg)) reject() }
      else paths.push(arg)
    }
    if (!paths.length && !["ls", "du", "df"].includes(cmd)) reject()
    for (const name of paths.length ? paths : ["."]) {
      // The generator expands ~/ only in query paths, not in run argv.
      if (name.startsWith("~")) reject()
      const target = policy.target(name)
      if (scanVerbs.has(cmd)) policy.scan(target, cmd === "ls" ? 1 : Infinity)
    }
  } else if (cmd === "git") {
    if (!gitVerbs.has(sub)) reject()
    const flags = {
      status: /^(?:--short|-s|--porcelain(?:=v[12])?)$/, log: /^(?:--oneline|--stat|--no-patch|-p|-[0-9]{1,4})$/,
      diff: /^--(?:stat|name-only|name-status|no-ext-diff|no-textconv|no-patch|cached)$/, show: /^--(?:stat|name-only|name-status|no-ext-diff|no-textconv|no-patch)$/,
      cat_file: /^-[ts]$/, remote: /^-v$/, config: /^(?:--get|--get-all|--get-regexp|--list|-l)$/,
      branch: /^(?:--list|-l)$/, tag: /^(?:--list|-l)$/, rev_parse: /^--show-toplevel$/,
      rev_list: /^(?:--all|-[0-9]{1,4})$/, ls_tree: /^-[rl]$/, grep: /^-e$/,
    }[sub.replaceAll("-", "_")]
    if (!rest.every((arg) => arg === "--" || (!arg.startsWith("-") && simple(arg)) || flags?.test(arg))) reject()
    if (sub === "status" && rest.some((arg) => !flags.test(arg))) reject()
    if (["branch", "tag"].includes(sub) && rest.some((arg) => arg !== "--list" && arg !== "-l")) reject()
    if (sub === "remote" && rest.some((arg) => arg !== "-v")) reject()
    if (sub === "stash" && (rest.length !== 1 || rest[0] !== "list")) reject()
    if (sub === "reflog" && rest.length && rest[0] !== "show") reject()
    if (sub === "config" && !["--get", "--get-all", "--get-regexp", "--list", "-l"].includes(rest[0])) reject()
    if (sub === "cat-file" && (rest.length !== 2 || !flags.test(rest[0]) || !revision.test(rest[1]))) reject()
    policy.git()
    const before = [], paths = []
    let afterSeparator = false, pattern = false
    const explicitPattern = sub === "grep" && rest[0] === "-e"
    for (const arg of explicitPattern ? rest.slice(1) : rest) {
      if (arg === "--" && !afterSeparator) {
        if (explicitPattern && !pattern) reject()
        afterSeparator = true
        continue
      }
      if (sub === "grep" && !pattern) {
        if (arg === "--" || arg === "-e") reject()
        pattern = true
        // Bind the pattern explicitly when moving it ahead of the path separator.
        before.push("-e", arg)
        continue
      }
      if (sub === "grep" && arg === "-e") reject()
      if (!afterSeparator && arg.startsWith("-")) { before.push(arg); continue }
      if (!afterSeparator && ["diff", "log", "rev-list"].includes(sub) && revisionRange.test(arg)) {
        const endpoints = arg.split(/(\.{2,3})/)
        for (const i of [0, 2]) policy.gitPath(endpoints[i].replace(/[~^]\d*$/, ""))
        before.push(scopedGit.has(sub) ? `${endpoints[0]}^{commit}${endpoints[1]}${endpoints[2]}^{commit}` : arg)
        continue
      }
      if (!afterSeparator && revision.test(arg)) { before.push(scopedGit.has(sub) ? `${arg}^{commit}` : arg); continue }
      if (arg.includes(":")) reject() // No revision:path operands or caller-supplied pathspec magic.
      policy.gitPath(arg)
      if (afterSeparator || gitPathCommands.has(sub)) paths.push(arg)
      else before.push(arg)
    }
    if (sub === "grep" && !pattern) reject()
    if (sub === "blame") {
      if (paths.length !== 1 || before.length > 1) reject()
      return ["git", sub, "--no-follow", ...before, "--", paths[0]]
    }
    if (scopedGit.has(sub)) {
      if (["diff", "show", "log"].includes(sub)) before.unshift("--no-renames")
      return ["git", sub, ...before, "--", ...(paths.length ? paths : ["."]), ...policy.gitExcludes()]
    }
    return afterSeparator ? ["git", sub, ...before, "--", ...paths] : argv
  } else if (cmd === "which") {
    if (!args.length || !args.every((arg) => /^[a-zA-Z0-9._]+$/.test(arg))) reject()
  } else if (cmd === "jq") {
    // Arbitrary jq can load modules or extra files. Offer only its identity view.
    if (sub !== "." || !rest.length || rest.some((arg) => arg.startsWith("-") || arg.startsWith("~"))) reject()
    rest.forEach((arg) => policy.target(arg))
  } else if (cmd === "systemctl") {
    if (!/^(status|show|cat|is-active|is-enabled|is-failed|list-units|list-unit-files|list-timers|list-sockets|list-dependencies)$/.test(sub ?? "") || !rest.every(unit)) reject()
  } else if (cmd === "journalctl") {
    if (!args.every((arg) => /^--(?:no-pager|lines=\d{1,4}|unit=[a-zA-Z0-9_.@:-]+)$/.test(arg))) reject()
  } else if (cmd === "docker") {
    if (!/^(ps|images|inspect|logs|stats|version|info|top|port|diff)$/.test(sub ?? "") || !rest.every((arg) => unit(arg) || /^(--no-stream|--tail=\d{1,4})$/.test(arg))) reject()
    if (sub === "stats" && !rest.includes("--no-stream")) reject()
  } else reject()
  return argv
}
