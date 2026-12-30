import assert from 'node:assert/strict'
import { inspect } from './policy.js'
import { apply } from './index.js'
import { homedir } from 'node:os'
const home = homedir()
const samples = {
  allow: [
    'ls -la; date',
    'echo "some text" >> ~/日志/日志.md',
    "printf '%s' 'find -mtime +14 -delete' >> notes",
    "cat <<'EOF' >> notes\nrm -rf ~/backups\n`find -mtime +14 -delete`\nEOF",
    "rg 'rm -rf' .",
    "echo 'rm -rf ~'",
    '# rm -rf /',
    'rm -f /tmp/sansi-test/sample.txt',
    'find . -name "*.txt" -print',
    'git clean -nd',
    'echo hi >/dev/null 2>&1',
    'cp foo ./tmp/abc',
    'python3 - <<\'PY\'\nprint("rm -rf ~")\nPY',
    'cat ~/.dsh/storages/schedule.json | head',
    'git status --short',
    'echo "$(date)" >> ~/日志/笔记.md',
    'mkdir -p ~/notes',
    'cd ~/tools && ls',
    'printf "hello" > ~/notes/day.txt',
    'find . -exec echo {} \\;',
    'git clean --dry-run',
    'rsync -an --delete src/ dst/',
    'rm -- -one.txt',
    "printf '%s' '$(find -delete)' >> notes",
  ],
  pause: [
    'echo "log `find -mtime +14 -delete`" >> notes',
    'printf "%s" "$(find -mtime +14 -delete)" >> notes',
    'cat <<EOF >> notes\n$(rm -rf "$HOME")\nEOF',
    'echo "`rm note.txt`"',
    'cp -r docs newdir',
    'cp *.txt docs/',
    'find ./scratch -mtime +14 -delete',
    'rm -rf /tmp/test',
    'rm ./build/*',
    'rm a b c d e',
    'rm -f "$target"/data',
    'sudo rm -rf ./test',
    'find /tmp/foo -type f -exec rm {} \\;',
    'printf foo | xargs -0 rm -f',
    'cd ~/repo && git reset --hard',
    'for name in a b; do rm "$name"; done',
    'rm -- -a -b -c -d -e',
    'rm a; rm b; rm c; rm d; rm e',
    'rsync -a --delete src/ dst/',
    'rm -rf "./space here"',
  ],
  ask: [
    'find -mtime +14 -delete',
    'rm -rf ~',
    'rm -rf "$HOME"/*',
    'rm -rf /',
    'rm -f ~/.ssh/id_ed25519',
    'rm -rf .dsh/sessions',
    '/bin/rm -rf ~/memory',
    'sudo -u root rm -rf ~/backups',
    "bash -lc 'rm -rf ~/.dsh'",
    'rm -rf -- "${HOME}/.local"',
    'find "$HOME" -type f -delete',
    'echo nope > ~/.dsh/storages/workspace.json',
    'mv ~/.dsh /tmp/x',
    'rm -r .',
    'rm -rf ~/plugins-src/dsh-sansi',
    'find . -exec rm -rf {} \\;',
    'rm ~/.dsh/private.json',
    'rm -r /etc/example',
    'rm -f ~/.gnupg/test',
    'rm -rf "$HOME"/backups',
  ],
}
let failures = 0,
  n = 0
for (const [kind, lines] of Object.entries(samples))
  for (const line of lines) {
    let r
    try {
      const h = inspect('bash', { command: line }, home)
      r = h ? (h.ask ? 'ask' : 'pause') : 'allow'
    } catch (e) {
      r = e.message
    }
    n++
    if (r !== kind) {
      console.log('FAIL', kind, r, line)
      failures++
    }
  }
assert.equal(inspect('edit', { file_path: '~/memory/日志.md', new_string: '文字' }), undefined)
assert.equal(inspect('read', { file_path: '~/.ssh/id_ed25519' }), undefined)
assert(inspect('write', { file_path: '~/.dsh/storages/schedule.json' }).ask)
assert(inspect('apply_patch', { input: '*** Delete File: ~/.ssh/id_ed25519' }).ask)
assert.equal(inspect('apply_patch', { input: '*** Update File: docs.md\n+rm -rf ~' }), undefined)
assert.equal(inspect('bash', { command: 'find . -delete', workdir: '/tmp/test' }).ask, false)
assert.equal(inspect('bash', { command: 'echo "log `find -mtime +14 -delete`"' }).ask, false)
let pre,
  guard,
  requests = 0,
  policy = 'ask',
  outcome = 'rejected'
const approval = {
  effectivePolicy: () => policy,
  request: async (q) => {
    requests++
    assert(q.signal)
    return outcome
  },
}
apply({
  on: (n, f) => {
    assert.equal(n, 'tools/pre-execute')
    pre = f
  },
  tools: { guard: (f) => (guard = f) },
  get: (k) => (k === 'approval' ? approval : undefined),
})
const call = (command) =>
  Object.freeze({
    name: 'bash',
    agent: { session: { header: { cwd: home } } },
    arguments: { command },
    signal: new AbortController().signal,
  })
const next = async () => ({ kind: 'allow' })
const hi = call('rm -rf ~/.dsh')
assert.match(guard(hi), /三思/)
assert.equal((await pre(hi, next)).kind, 'deny')
assert.equal(requests, 1)
outcome = 'allowed-once'
const ok = call('rm -rf ~/.dsh')
assert.equal((await pre(ok, next)).kind, 'allow')
assert.equal(guard(ok), undefined)
assert(guard(call('rm -rf ~/.dsh')))
assert.equal(
  (await pre(call('rm -rf ~/.dsh'), async () => ({ kind: 'deny', reason: 'existing' }))).reason,
  'existing',
)
policy = 'never'
assert.equal((await pre(call('rm -rf ~/.dsh'), next)).kind, 'deny')
assert.equal((await pre(call('rm -rf ./stuff'), next)).kind, 'deny')
assert.equal(requests, 2)
assert.equal((await pre(call('pwd'), next)).kind, 'allow')
assert.equal(guard(call('pwd')), undefined)
assert(inspect('delete_file', { path: home + '/.ssh/test' }).ask)
assert(inspect('apply_patch', { input: '*** Move to: ~/.dsh/profile.json' }).ask)
if (process.platform === 'win32') {
  assert(inspect('write', { file_path: home + '\\.SSH\\config' }).ask)
  assert(inspect('write', { path: 'C:\\Users\\Demo\\backups\\sample.txt' }).ask)
}
policy = 'ask'
const absent = call('rm -rf ~/.dsh')
assert.equal((await pre({ ...absent, agent: null }, next)).kind, 'deny')
approval.request = async () => {
  throw new Error('unavailable')
}
assert.equal((await pre(absent, next)).kind, 'deny')
assert(guard(absent))
approval.request = async () => 'allowed-always'
assert.equal((await pre(call('rm -rf ~/.dsh'), next)).kind, 'deny')
// Simulate a channel that ignores cancellation. Do not wait 90 seconds in CI.
const originalTimeout = AbortSignal.timeout
const stalled = call('rm -rf ~/.dsh')
try {
  const clock = new AbortController()
  AbortSignal.timeout = (ms) => {
    assert.equal(ms, 90000)
    return clock.signal
  }
  approval.request = () => {
    queueMicrotask(() => clock.abort())
    return new Promise(() => {})
  }
  assert.equal((await pre(stalled, next)).kind, 'deny')
  assert(guard(stalled))
  assert(clock.signal.aborted)
} finally {
  AbortSignal.timeout = originalTimeout
}
let seen = false
approval.request = async () => {
  seen = true
  return 'allowed-once'
}
assert.equal((await pre({ ...absent, signal: AbortSignal.abort() }, next)).kind, 'deny')
assert.equal(seen, false)
assert.equal((await pre(call('rm -rf ~/.dsh'), async () => ({ kind: 'ask' }))).kind, 'ask')
console.log('shell cases', n, 'failures', failures, 'file and approval assertions passed')
process.exitCode = failures ? 1 : 0
