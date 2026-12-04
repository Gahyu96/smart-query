#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { findBash } from './client-mcp/bash-path.mjs'
import { limitValue, loadPolicy } from './client-mcp/policy.mjs'

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 30000, ...options })
  if (r.error) throw r.error
  return r
}
function install() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('Node 22+ required')
  const { values: v } = parseArgs({ options: {
    root: { type: 'string', multiple: true }, config: { type: 'string' }, scope: { type: 'string', default: 'user' },
    name: { type: 'string', default: 'smart-query' }, bash: { type: 'string' }, force: { type: 'boolean' },
    'dry-run': { type: 'boolean' }, 'max-bytes': { type: 'string' }, 'max-chars': { type: 'string' },
  } })
  if (!['user','local','project'].includes(v.scope) || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.test(v.name)) throw Error('invalid scope or server name')
  const config = path.resolve(v.config ?? path.join(os.homedir(), '.config/smart-query/policy.json'))
  const roots = (v.root ?? [process.cwd()]).map(p => fs.realpathSync(p))
  for (const p of roots) if (!fs.statSync(p).isDirectory()) throw Error('--root must be a directory')
  const policy = { cwd: roots[0], allowRoots: roots.slice(1), bash: v.bash ? fs.realpathSync(v.bash) : findBash() }
  const args = [fileURLToPath(new URL('./client-mcp/server.mjs', import.meta.url)), '--config', config]
  for (const key of ['max-bytes', 'max-chars']) if (v[key] !== undefined) args.push(`--${key}`, String(limitValue(key, v[key])))
  const server = { type: 'stdio', command: process.execPath, args, alwaysLoad: true }
  const keep = fs.existsSync(config) && !v.force
  const registration = ['mcp', 'add-json', '-s', v.scope, v.name, JSON.stringify(server)]
  if (v['max-chars'] && !v['max-bytes'] && !keep && !process.env.SMART_QUERY_MAX_BYTES) limitValue('derived maxBytes', Math.max(9888, Number(v['max-chars'])*4))
  if (keep) loadPolicy(process.env, process.cwd(), { ...v, config })
  if (v['dry-run']) { console.log(JSON.stringify({ config, action: keep ? 'keep' : 'write', policy: keep ? undefined : policy, server, scope: v.scope, name: v.name }, null, 2)); return }
  if (!keep) {
    fs.mkdirSync(path.dirname(config), { recursive: true, mode: 0o700 })
    fs.writeFileSync(config, JSON.stringify(policy, null, 2) + '\n', { flag: v.force ? 'w' : 'wx', mode: 0o600 })
  }
  // Check the exact deployment before removing an existing working registration.
  const msg = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
  const smoke = run(server.command, args, { input: [msg(1,'initialize',{}), msg(2,'tools/list'), msg(3,'tools/call',{ name:'query', arguments:{ queries:[{op:'run',argv:['pwd']}] } })].join('\n')+'\n' })
  if (smoke.status !== 0) throw Error(smoke.stderr || 'stdio startup failed')
  const [init, list, result] = smoke.stdout.trim().split('\n').map(JSON.parse)
  if (init?.result?.serverInfo?.name !== 'smart-query' || list?.result?.tools?.[0]?.name !== 'query' || result?.result?.isError !== false || !result.result.content[0].text.includes('run pwd')) throw Error('stdio smoke check failed')
  let cmd = 'claude', prefix = []
  if (process.platform === 'win32') {
    const paths = run(path.join(process.env.SystemRoot || 'C:/Windows', 'System32/where.exe'), ['$PATH:claude']).stdout.trim().split(/\r?\n/)
    cmd = paths.find(p => /\.exe$/i.test(p))
    if (!cmd) { // npm's cmd shim cannot safely carry arbitrary JSON through cmd.exe.
      const shim = paths.find(p => /\.cmd$/i.test(p))
      const entry = shim && path.join(path.dirname(shim), 'node_modules/@anthropic-ai/claude-code/cli.js')
      if (!entry || !fs.existsSync(entry)) throw Error('Claude CLI executable not found')
      cmd = process.execPath; prefix = [entry]
    }
  }
  const removed = run(cmd, [...prefix, 'mcp', 'remove', v.name, '-s', v.scope])
  if (removed.status !== 0 && !/not found|does not exist|no .*server|not registered/i.test(removed.stderr+removed.stdout)) throw Error(removed.stderr || 'claude mcp remove failed')
  const added = run(cmd, [...prefix, ...registration])
  if (added.status !== 0) throw Error(added.stderr || 'claude mcp add-json failed')
  console.log(`Registered ${v.name} (${v.scope}); stdio check passed.`)
}
try { install() } catch (e) { console.error(e.message); process.exitCode = 1 }
