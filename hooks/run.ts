import type { EngineInterface } from 'claude-code'

export async function memhole($: EngineInterface, args: string[], stdin?: string): Promise<unknown> {
  const ran = await $.process.run(['node', `${$.plugin.root}/scripts/entry.mjs`, 'memhole', '--json', ...args], {
    cwd: $.plugin.root,
    timeoutMs: 60_000,
    env: { MEMHOLE_TRAIL_CHAT: '' },
    ...(stdin === undefined ? {} : { stdin }),
  })
  if (ran.exitCode === 0) return JSON.parse(ran.stdout)
  let said: { error?: string } | undefined
  try { said = JSON.parse(ran.stdout) } catch {  }
  throw new Error(said?.error ?? (ran.stderr.trim() || `exit ${ran.exitCode}`))
}
