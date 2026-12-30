import { inspect } from './policy.js'

export const name = 'sansi'
export const inject = ['tools']

export function apply(ctx) {
  // Decisions belong to exactly one immutable call. Never whitelist a session.
  const checked = new WeakMap()
  const granted = new WeakSet()
  function decide(exec) {
    if (!checked.has(exec)) {
      let cwd = exec.agent?.session?.header?.cwd
      try {
        if (exec.agent) cwd = ctx.get('workingDirectory')?.get(exec.agent.session) || cwd
      } catch {
        /* use the recorded workspace */
      }
      let result
      try {
        result = inspect(exec.name, exec.arguments, cwd)
      } catch {
        result = { reason: '三思已暂停。无法解析这次操作，请缩小范围，改用明确的路径或文件工具。' }
      }
      checked.set(exec, result)
    }
    return checked.get(exec)
  }
  ctx.on('tools/pre-execute', async (exec, next) => {
    const hit = decide(exec)
    if (!hit) return next()
    const deny = { kind: 'deny', reason: hit.reason }
    if (!hit.ask || !exec.agent) return deny
    const existing = await next()
    if (existing.kind !== 'allow' && existing.kind !== 'ask') return existing
    // A cancelled tool or an absent approval channel must never grant access.
    const deadline = AbortSignal.timeout(90_000)
    const signal = exec.signal ? AbortSignal.any([exec.signal, deadline]) : deadline
    if (signal.aborted) return deny
    let onAbort
    try {
      const service = ctx.get('approval')
      if (!service || service.effectivePolicy(exec.agent.session) !== 'ask') return deny
      const cancelled = new Promise((resolve) => {
        onAbort = () => resolve('rejected')
        signal.addEventListener('abort', onAbort, { once: true })
      })
      const pending = service.request({
        agent: exec.agent,
        toolName: exec.name,
        callId: exec.callId,
        reason: hit.reason + ' 请核对本次调用的目标。只可批准一次，90 秒未确认将取消。',
        signal,
      })
      const outcome = await Promise.race([pending, cancelled])
      if (outcome !== 'allowed-once' || signal.aborted) return deny
    } catch {
      return deny
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort)
    }
    granted.add(exec)
    return existing
  })
  // The last guard still applies when another listener short-circuits pre-execute.
  ctx.tools.guard((exec) => (granted.has(exec) ? undefined : decide(exec)?.reason))
  console.info('[sansi] v1.0.1 ready: tools/pre-execute + final guard')
}
