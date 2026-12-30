// Read text only. Do not spawn a shell or call dsh.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { inspect } from './policy.js'

const examples = [
  'find ./cache -type f -print',
  'rm -rf ./cache',
  'find -mtime +14 -delete',
  'echo "log: $(find -mtime +14 -delete)" >> notes',
]
const stdin = process.argv[2] === '--stdin'
const samples = stdin ? [readFileSync(0, 'utf8')] : examples
for (const text of samples) {
  const decision = inspect('bash', { command: text }, stdin ? process.cwd() : homedir())
  const label = !decision ? '通过' : decision.ask ? '需单次审批' : '退回'
  console.log('[' + label + ']', stdin ? '' : text)
  if (decision) console.log('  ' + decision.reason)
}
