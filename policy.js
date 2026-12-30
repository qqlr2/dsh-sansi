// Data-only inspection. Never run or expand the inspected script.
import { posix as path } from 'node:path'
import os from 'node:os'
import { Parser, Language } from 'web-tree-sitter'
import { createRequire } from 'node:module'
await Parser.init()
const lang = await Language.load(
  createRequire(import.meta.url).resolve('tree-sitter-bash/tree-sitter-bash.wasm'),
)
const parser = new Parser()
parser.setLanguage(lang)

// Bash paths use slash separators even when the Node host is on Windows.
function canonical(value) {
  if (process.platform !== 'win32') return value
  return value
    .replaceAll('\\', '/')
    .replace(/^([a-z]):(?=\/|$)/i, '/$1')
    .toLowerCase()
}
const home = canonical(os.homedir())
const batch = 5
const roots = new Set(['/', '/home', '/usr', '/etc', '/var', '/opt', '/root', '/tmp', home])
const critical = [
  '.ssh',
  '.gnupg',
  '.dsh',
  '.local/lib/node_modules/@deepseek-ai/dsh',
  '.local/bin/dsh',
  'plugins-src/dsh-sansi',
  'memory',
  'backups',
  '.basic-memory',
]
const within = (p, dir) => p === dir || p.startsWith(dir + '/')
function literal(word) {
  return word.replace(/\\\n/g, '').replace(/["']/g, '').replace(/\\(.)/g, '$1')
}
function absolute(word, cwd) {
  return path.resolve(
    cwd,
    canonical(literal(word).replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home)),
  )
}
function scope(word, cwd, removal) {
  const full = absolute(word, cwd)
  const local = path.relative(home, full)
  const dynamic = /[$`*?\[{}]/.test(full)
  const first = full.search(/[$`*?\[{}]/)
  const parent = dynamic ? path.dirname(full.slice(0, first) + 'X') : full
  const unknownBase = /^\$(?!HOME(?:$|\/)|\{HOME\})/.test(literal(word))
  const sensitive =
    (!unknownBase && roots.has(parent)) ||
    within(full, '/etc') ||
    [
      '.dsh',
      '.local',
      '.config',
      '.local/bin',
      '.local/lib',
      '.local/state',
      'plugins-src',
    ].includes(local) ||
    /^\.local\/node-v[^/]+(?:\/|$)/.test(local) ||
    /(?:^|\/)(?:backups?|备份)(?:\/|$)/i.test(local) ||
    critical.some((dir) => within(local, dir) || (removal && within(dir, local))) ||
    /^\.local\/state\/(?:[^/]+-)?dsh-recovery(?:-|\/|$)/.test(local)
  return { sensitive, dynamic }
}
const scriptNames = new Set([
  'bash',
  'shell',
  'sh',
  'exec_command',
  'run_shell_command',
  'terminal',
  'bash_persistent',
])
const high = (what) => ({
  ask: true,
  reason:
    '三思已暂停。' + what + '。需要用户对本次调用单独确认。未获确认请保留现场，不要换工具重试。',
})
const pause = (what) => ({
  ask: false,
  reason:
    '三思已暂停。' +
    what +
    '。请先只读列出目标和数量，核对目录，再缩小到必要的明确路径。不要原样重试。',
})
const hidden = {
  ask: false,
  reason:
    '三思已拦下整条命令，尚未执行。命令替换中包含删除或覆盖，写日志时反引号和 $() 也会运行。find 未写起点会从工作目录递归查找。记录文字请改用文件工具或带引号的 heredoc。',
}
const parseFailure = {
  ask: false,
  reason: '三思无法可靠解析这条可能涉及删除或覆盖的命令，未执行。请拆成简单步骤，并先预览目标。',
}
const isRiskText =
  /\b(?:rm|rmdir|unlink|shred|truncate|mkfs|wipefs|xargs|rsync|dd|mv)\b|-delete\b|git\s+(clean|reset)|>[^>\s]/
const wrappers = new Set([
  'sudo',
  'doas',
  'command',
  'exec',
  'nohup',
  'env',
  'nice',
  'timeout',
  'time',
  'builtin',
  'ionice',
  'busybox',
  'stdbuf',
])
function unpack(argv) {
  while (argv.length && wrappers.has(path.basename(literal(argv[0])))) {
    const wrapper = path.basename(literal(argv.shift()))
    while (argv.length) {
      const option = literal(argv[0])
      if (/^\w+=/.test(option)) {
        argv.shift()
        continue
      }
      if (!option.startsWith('-')) break
      argv.shift()
      if (option === '--') break
      if (
        /^(-u|-g|-C|-n|-s|-k|--user|--group|--chdir|--signal|--kill-after)$/.test(option) &&
        !(option === '-n' && wrapper === 'sudo')
      )
        argv.shift()
    }
    if (wrapper === 'timeout') argv.shift()
  }
}
function inspectShell(source, initial, level = 0) {
  if (level > 4 || source.length > 131072) return parseFailure
  let tree
  let cwd = initial,
    uncertain = false,
    result,
    count = 0,
    visits = 0
  const report = (hit, nested) => {
    if (!hit) return
    if (nested) result = hidden
    else if (!result || (hit.ask && result !== hidden)) result = hit
  }
  function targets(words, bulk, op, removal = true) {
    const scopes = words.map((w) => scope(w, cwd, removal))
    count += words.length
    if (scopes.some((x) => x.sensitive))
      return high(op + '涉及家目录、系统、身份文件、记忆、运行环境或备份')
    if (!removal && bulk) return pause(op + '可能批量覆盖文件')
    if (
      removal &&
      (bulk ||
        uncertain ||
        count >= batch ||
        !words.length ||
        scopes.some((x) => x.dynamic) ||
        words.some((w) => /^\.\.?\/?$/.test(literal(w))))
    )
      return pause(op + '范围较大或目标不明确')
  }
  function command(node, nested, loop) {
    const argv = node.namedChildren
      .filter(
        (n) =>
          !['variable_assignment', 'comment', 'file_redirect', 'heredoc_redirect'].includes(n.type),
      )
      .map((n) => n.text)
    unpack(argv)
    if (!argv.length) return
    const cmd = path.basename(literal(argv.shift()))
    const a = argv.map(literal)
    const end = a.indexOf('--')
    const files = a.filter((x, i) => (end >= 0 && i > end) || !x.startsWith('-'))
    const flags = a.filter((x, i) => (end < 0 || i < end) && x.startsWith('-'))
    const last = files.at(-1)
    if (cmd === 'cd' || cmd === 'pushd' || cmd === 'popd') {
      const target = last || '~'
      if (cmd === 'popd' || target === '-' || scope(target, cwd, false).dynamic) uncertain = true
      else cwd = absolute(target, cwd)
      return
    }
    if (/^(bash|sh|dash|zsh|ksh)$/.test(cmd) || cmd === 'eval') {
      const i = cmd === 'eval' ? -1 : a.findIndex((x) => /^-[a-zA-Z]*c/.test(x))
      if ((i >= 0 || cmd === 'eval') && argv[i + 1]) {
        let text = argv.slice(i + 1, cmd === 'eval' ? undefined : i + 2).join(' ')
        if (/^(['"])[\s\S]*\1$/.test(text)) text = text.slice(1, -1)
        return inspectShell(text, cwd, level + 1)
      }
    }
    if (cmd === 'find') {
      const deleting =
        a.includes('-delete') ||
        a.some(
          (x, i) =>
            /^-(?:exec|ok)(?:dir)?$/.test(x) &&
            /\b(rm|unlink|shred|rmdir|mv|truncate)\b/.test(a.slice(i + 1).join(' ')),
        )
      if (!deleting) return
      const start = []
      for (const arg of a) {
        if (/^(-[HLP]|--)$/.test(arg)) continue
        if (/^[-(!]/.test(arg)) break
        start.push(arg)
      }
      if (!start.length) return high('find 删除没有写起始目录，将从当前目录递归查找')
      return targets(start, true, 'find 递归删除')
    }
    if (cmd === 'xargs' && /\b(rm|unlink|shred|rmdir|mv|truncate|find|rsync)\b/.test(a.join(' ')))
      return pause('xargs 会对输入列表执行批量删除或覆盖')
    if (['rm', 'rmdir', 'unlink', 'shred', 'truncate'].includes(cmd)) {
      if (nested) return hidden
      const recursive = flags.some((x) => /^-[^-]*[rR]|^--recursive/.test(x))
      return targets(files, loop || recursive || cmd === 'shred', cmd + ' 删除或清空')
    }
    if (
      cmd === 'git' &&
      ((a.includes('clean') && !flags.some((x) => x === '--dry-run' || /^-[^-]*n/.test(x))) ||
        (a.includes('reset') && a.includes('--hard')) ||
        (a.includes('rm') && flags.includes('-r')))
    )
      return targets([cwd], true, 'Git 批量清理')
    if (
      cmd === 'rsync' &&
      flags.some((x) => x.startsWith('--delete') || x === '--remove-source-files') &&
      !flags.some((x) => /^-[^-]*n/.test(x) || x === '--dry-run')
    )
      return targets(files, true, '同步删除')
    if (cmd === 'mv' || cmd === 'cp' || cmd === 'install' || cmd === 'tee') {
      if (!last) return
      if (cmd === 'mv') return targets(files, loop || files.length > 2, '移动或覆盖')
      return targets(
        cmd === 'tee' ? files : [last],
        loop ||
          files.length > 2 ||
          flags.some((x) => /^-[^-]*[rR]|^--recursive/.test(x)) ||
          files.some((x) => /[*?\[]/.test(x)),
        '覆盖文件',
        false,
      )
    }
    if (cmd === 'sed' && flags.some((x) => /^-[^-]*i|^--in-place/.test(x))) {
      const dest = files.length > 1 ? files.slice(1) : files
      return targets(dest, loop, '原地改写')
    }
    if (cmd === 'dd' && a.some((x) => x.startsWith('of=')))
      return high('dd 将直接覆盖输出文件或设备')
    if (/^(mkfs(\..*)?|wipefs|blkdiscard)$/.test(cmd))
      return high('存在破坏文件系统或磁盘数据的风险')
  }
  try {
    tree = parser.parse(source)
    if (!tree) return parseFailure
    const stack = [[tree.rootNode, false, false]]
    while (stack.length) {
      const [node, nested, loop] = stack.pop()
      if (++visits > 24000) return parseFailure
      if (node.type === 'command') report(command(node, nested, loop), nested)
      if (node.type === 'file_redirect' && /^\d*(?:&?>[|]?)(?![>&])/.test(node.text)) {
        const dest = node.childForFieldName('destination')?.text
        if (dest && dest !== '/dev/null') report(targets([dest], loop, '重定向覆盖', false), nested)
      }
      if (result === hidden) return result
      if (
        ['word', 'raw_string', 'comment', 'string_content', 'heredoc_content'].includes(node.type)
      )
        continue
      const sub = nested || ['command_substitution', 'process_substitution'].includes(node.type)
      const many =
        loop || ['for_statement', 'while_statement', 'c_style_for_statement'].includes(node.type)
      const children = node.namedChildren
      for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], sub, many])
    }
    if (!result && tree.rootNode.hasError && isRiskText.test(source)) return parseFailure
    return result
  } finally {
    tree?.delete()
  }
}
export function inspect(name, args = {}, cwd = home) {
  if (!args || typeof args !== 'object') return
  if (!cwd || typeof cwd !== 'string') cwd = home
  cwd = canonical(cwd)
  if (scriptNames.has(name)) {
    const cmd = args.command ?? args.cmd
    if (typeof cmd === 'string')
      return inspectShell(
        cmd,
        typeof args.workdir === 'string' ? absolute(canonical(args.workdir), cwd) : cwd,
      )
  }
  // Keep ordinary incremental note-taking possible. Removing or replacing whole
  // memory files, and touching identities or the runtime, still requires review.
  const note = (p) => within(absolute(canonical(p), cwd), path.join(home, 'memory'))
  if (name === 'apply_patch') {
    const rows = [
      ...String(args.input ?? args.patch ?? '').matchAll(
        /^\*\*\* (Add File|Delete File|Update File|Move to): (.+)$/gm,
      ),
    ]
    if (
      rows.some(
        (m) =>
          !(note(m[2]) && m[1] === 'Update File') && scope(canonical(m[2]), cwd, true).sensitive,
      )
    )
      return high('补丁会改动受保护的路径')
    if (rows.filter((m) => m[1] === 'Delete File' || m[1] === 'Move to').length >= batch)
      return pause('同一补丁会批量删除或移动文件')
  }
  if (
    ['write', 'edit', 'str_replace_editor', 'delete', 'delete_file', 'remove_file'].includes(name)
  ) {
    const file = args.file_path ?? args.path
    if (args.command === 'view' || typeof file !== 'string') return
    if (name === 'edit' && note(file) && args.new_string && !args.replace_all) return
    if (scope(canonical(file), cwd, true).sensitive)
      return high('将改动身份文件、记忆、运行环境或备份')
  }
}
