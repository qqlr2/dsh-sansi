# 三思 · dsh-sansi

**在 DeepSeek Harness（dsh）执行工具之前，拦下可能误删数据的操作。**

有时候，Agent 只是想把一条清理命令写进日志。可一旦把它放进双引号里的反引号或 `$(...)`，Bash 就可能先执行它。要是里面的 `find` 又漏写了起始目录，清理范围就会变成当前工作目录和所有子目录。

三思会检查整条命令。遇到这类写日志的意外，它会退回本次调用，说明哪里有风险，并提示如何把命令当作文字保存。

[安装](#安装) · [安全预览](#安全预览) · [保护范围](#保护范围) · [卸载](#卸载) · [下载发布包](https://github.com/qqlr2/dsh-sansi/releases/latest)

## 它会怎么处理

下面是检查器的输入示例。**请勿把表中的命令复制到终端执行。**

| 模型打算做的事 | 三思的处理 |
| --- | --- |
| 用 `find ./cache -type f -print` 列出文件 | 通过，保留 dsh 原有的审批流程 |
| 递归删除一个缓存目录，或一次点名删除至少 5 个文件 | 退回。建议先列出目标、核对数量并缩小范围 |
| 写日志时在命令替换里执行删除 | 退回整条命令，避免误执行 |
| 使用带删除动作的 `find`，没有指定起始目录 | 请求单次审批 |
| 删除家目录、会话记录、密钥目录或备份 | 请求单次审批 |

**无人回应时不会自动放行。** 三思只接受当前调用的 `allowed-once`。审批被拒、审批渠道不可用、审批策略不是 `ask`、调用取消或三思的 90 秒等待期届满，都会拒绝本次操作。重新发起的工具调用会重新检查。三思不会替你批准 dsh 原有的审批请求。

## 安装

实测环境为 Linux、Node.js 24.9.0、pnpm 12.30.1 和 `@deepseek-ai/dsh 0.2.2-rc.5` 的 `web` profile。这是独立社区插件。插件声明了实测的 dsh 版本，其他版本的审批接口可能不同。

先确认 `node`、`npm`、`pnpm` 和 `dsh` 都在当前终端可用。下面从固定版本安装，也可以下载 [v1.0.1 的 ZIP](https://github.com/qqlr2/dsh-sansi/releases/tag/v1.0.1)，解压后从插件目录执行 `npm ci` 及后续步骤。

```bash
git clone --depth 1 --branch v1.0.1 https://github.com/qqlr2/dsh-sansi.git
cd dsh-sansi
npm ci --ignore-scripts
npm test
npm run preview
```

确认测试通过后，在没有任务运行时安装到实际使用的 profile。以下以 `web` 为例。

```bash
dsh plugin --profile web add "file:$PWD" --ignore-scripts
dsh --profile web --dump-config | grep -F 'name: dsh-sansi'
```

看到 `name: dsh-sansi` 表示配置已包含插件。保留本地源码目录。等当前工作保存完毕，再按原来的方式启动或重启该 profile，检查启动日志里的 `[sansi] v1.0.1 ready`。其他 profile 需要单独安装。请勿把完整配置转储贴到公开 issue 中。

如果 dsh 报版本不兼容，请先核对 `dsh --version` 和 [dsh 插件管理文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md)，保留原有的版本检查。

## 安全预览

`npm run preview` 会用四段内置文本演示三种处理结果，**不会运行被检查的命令**，也不会启动模型。需要检查自己的 Bash 文本时，在插件目录读取一个本地文本文件。

```bash
node preview.mjs --stdin < candidate.txt
```

标准输入模式以当前目录为工作目录。内置示例使用家目录。不要把待检查的命令直接拼进 Shell 字符串。

## 保护范围

- 用本地 WebAssembly 版 Tree-sitter 解析 Bash，识别常见的删除、覆盖、命令替换、循环、通配符、`find`、`xargs`、Git 清理和 rsync 同步删除。另检查部分文件写入、编辑、删除与补丁工具。
- 对 `~/.dsh`、`~/.ssh`、`~/.gnupg`、备份目录和部分运行环境路径采用更严格的检查。阈值与路径清单见 [policy.js](./policy.js)。五个目标是显式批量删除的判断条件之一，单个高风险目标也能触发拦截。
- 通过 `tools/pre-execute` 与最终的 `tools.guard` 检查工具调用。解析过程不调用其他模型，插件不自行保存命令正文。dsh 本身仍按其配置记录会话和审批。
- 只覆盖已装载插件的 dsh 工具链。静态检查无法可靠推断变量、别名、符号链接、任意脚本内部行为或真实文件数量。独立终端、其他 Agent 和绕开该工具链的进程不受保护。Windows 通过了本地检查器测试，尚未验证 Windows 的 dsh 集成，也不解析 PowerShell 或 CMD 语法。

三思可能误报，也可能漏报。请给重要数据保留独立备份，定期验证能否恢复，并限制 Agent 的系统权限。

## 卸载

在 profile 空闲时执行下列命令，随后按原方式重新启动该 profile。

```bash
dsh plugin --profile web remove dsh-sansi
```

## 反馈与许可

报告误拦或漏拦时，请提供 dsh 和 Node.js 版本、操作系统、经过脱敏的最小输入、预期与实际结果。不要上传密钥、个人目录、完整日志或会话文件。

[MIT](./LICENSE) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
