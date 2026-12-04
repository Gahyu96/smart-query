import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export function findBash() {
  if (process.platform !== 'win32') return '/bin/bash'
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:/Program Files']
    .filter(Boolean).map(p => path.join(p, 'Git'))
  const lookup = root => {
    for (const sub of ['bin', 'usr/bin']) {
      const exe = path.join(root, sub, 'bash.exe')
      if (fs.statSync(exe, { throwIfNoEntry: false })?.isFile()) return exe
    }
  }
  for (const root of roots) { const exe = lookup(root); if (exe) return exe }
  const where = path.join(process.env.SystemRoot || 'C:/Windows', 'System32/where.exe')
  const git = spawnSync(where, ['$PATH:git.exe'], { encoding: 'utf8', windowsHide: true })
  for (const file of (git.stdout || '').trim().split(/\r?\n/)) {
    if (path.isAbsolute(file)) { const exe = lookup(path.dirname(path.dirname(file))); if (exe) return exe }
  }
  throw new Error('Git Bash not found; install Git for Windows or specify --bash')
}
