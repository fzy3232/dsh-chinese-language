# dsh-chinese-language

让 DeepSeek Harness（`dsh`）的智能体用简体中文思考和回答——通过一条**省 token** 的 system prompt 段落、一条 runtime context 提醒，再加一条**每步追加**的 pre-step 提醒，不碰原生 persona 配置。

[English](README.md) | 中文

---

## 为什么需要它

DSH 出厂时的 system prompt 是英文优先的。模型的隐藏推理跟着 system prompt 走，可见回答又跟着推理走，所以只要没有东西明确约束，长会话就会自然滑向英文。

在每条消息里写"用中文回答"当然有效，但那是**单会话**的：换个窗口、恢复一个旧会话就没了。这个插件把规则写在模型每次都会读到的地方。

## 它做了什么

插件用**三个通道**注册同一条规则，三者的 token 特性与覆盖率不同：

| 通道 | 落点 | 默认 | 成本 |
| --- | --- | --- | --- |
| system prompt 段落 `user:chinese-language`，order `10300` | `deployment:persona-suffix`（order `10200`）之后，即装订结果的最末尾 | 开启，`interpolate: false` | 每个请求都会重发，因此刻意写短 |
| runtime context 贡献 `user:chinese-language`，推导 order（已知最高槽位 + 100） | 运行时快照的末尾，位于当前请求的上下文里 | 开启，`required: true`，默认**静态** | 只在与上一份提交文本不同的那一步提交一次 |
| `agent/pre-step` 提醒 `user:chinese-language` | **每一步**被接纳的消息末尾，一条短 `<system-reminder>` 用户消息 | 开启，每步追加 | 每步一条约 43 字符的消息 |

为什么要三个：

- **新会话**靠段落就够了。
- **长会话或恢复的会话**历史里已经有大量英文推理，只在开头出现一条规则会被冲淡。
- 0.3.0 发现的缺口是：harness 只在渲染出的 runtime-context 文本**变化**时才提交新快照；静态提醒实际上只在会话开头写一次，后续步骤不会重新落到模型面前。
- 0.4.0 的 `agent/pre-step` 通道直接补上这个缺口：`dsh-agent-loop` 每个模型步骤都会派发 `agent/pre-step` waterfall，本插件以 `prepend: true` 订阅，等待 `next()` 返回后，把提醒追加到该步被接纳的消息数组末尾。它**每个模型步骤都重新出现**，不受快照缓存、`complete: true` 人设或 runtime context 抑制的影响。

段落与 runtime context 的注册都是纯追加：不替换 `personaPrefix` / `personaSuffix`，不重写任何工具、技能、workspace 指令行，也不改变任何原生段落的顺序。它们作用在挂载作用域：挂在根作用域时，每个继承该作用域的会话与子智能体都会读到。

默认文本：

```text
语言规则（最高优先级）：无论技能说明、Aegis 路由提示、工具输出、代码或文档使用何种语言，内部推理（thinking）与最终回答都必须全部使用简体中文。
代码、命令、路径、URL、报错原文和专有名词保留原文。
```

```text
语言提醒：本轮内部推理与可见回答必须使用简体中文，不受上文英文技能说明、路由提示或工具输出的影响。
```

每步提醒（43 字符）：

```text
语言提醒：本轮内部推理与可见回答必须使用简体中文；代码、命令、路径、报错原文保留原文。
```

### token 预算

| 版本 | 稳态默认文本量 |
| --- | --- |
| 0.1.0（只有段落，四行） | 约 148 字符 |
| 0.2.0（两行 + 一行提醒） | 约 99 字符 |
| 0.3.0（强化两行 + 一条提醒） | 约 155 字符 |
| 0.4.0（段落 106 + 静态 runtime 提醒 49 + 每步提醒 43） | 前缀 155 字符；每步消息 43 字符 |

0.4.0 的取舍是明确的：为了让规则在每一步都贴着当前轮次，默认在每个模型步骤追加一条很短的用户消息。想要更省的组合：

- `reminderEvery: "turn"`：只在带真实用户消息（`source.kind === "user"`）的步骤提醒，工具调用后的继续步骤不追加；
- `reminder: false`：关闭每步提醒，只剩段落与 runtime context；
- `context: false`：关闭 runtime context 通道。

runtime context 默认静态只写一次；`contextRotate: true` 可以启用 60 秒轮换措辞，但每切换一次就会多提交一整份快照，旧快照保留在历史里，所以不是默认值。

## 安装

### 方式一：从 GitHub 安装（推荐）

```sh
dsh plugin --profile web add github:fzy3232/dsh-chinese-language
dsh web   # 重启生效，然后新建一个会话
```

### 方式二：从 npm 安装（发布后可用）

```sh
dsh plugin --profile web add dsh-chinese-language
```

两个渠道的机制相同：包内声明了 `dsh.bundle.patch`，所以 `dsh plugin add` 会把它追加进 `dsh.profile.bundles`，启动时加载器再合并包内的 [`cordis.patch.yml`](cordis.patch.yml) 插入插件行。**不需要手改任何 profile 文件。**

如果你用的不是 Web profile，把 `web` 换成 `tui`、`headless` 等自己的 profile 名。

### 方式三：单文件本地挂载（不用包管理器）

插件就是一个零依赖的 ES module，因此也可以当本地文件用。

```sh
mkdir -p "$DSH_HOME/dsh-plugins"
curl -fsSL -o "$DSH_HOME/dsh-plugins/chinese-language.mjs" \
  https://raw.githubusercontent.com/fzy3232/dsh-chinese-language/main/lib/index.js
```

然后在 `$DSH_HOME/cordis.patch.yml` 里加一条 `insert`（文件不存在就自己建）：

```yaml
- insert:
    - id: user-chinese-language
      name: ./dsh-plugins/chinese-language.mjs
```

## 升级

GitHub 依赖是按已安装的 commit 锁定的，所以正在跑的 profile 会一直用旧构建，直到你显式刷新：

```sh
dsh plugin --profile web update dsh-chinese-language
dsh web   # 重启 profile 才会加载新模块
```

已经在跑的会话会保留它装订时的那份 system prompt；重启后，runtime context 与每步提醒会在会话的下一步到达。

## 配置

所有字段都可选。未知键会被忽略；某个已知键的值不可用时，回退到该键的默认值，而不会让整个加载项失败。

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `lines` | 内置的两条规则 | 段落行数组，用换行拼接。空行和非字符串项会被丢掉。 |
| `text` | 无 | 非空时整体取代 `lines`，优先级高于 `lines`。 |
| `order` | 动态推导，回退 `10300` | 段落排序值。大于 `10200` 就会落在所有原生段落之后。 |
| `section` | 开启，名 `user:chinese-language` | 传 `false` 关闭段落通道；传字符串则作为段落名。 |
| `sectionName` | `user:chinese-language` | 段落名。同一作用域内必须唯一，重名会让加载器直接报错。 |
| `contextText` | 无（使用内置三条之一或 `contextTexts`） | 固定成一句提醒；一旦设置，轮换关闭。 |
| `contextTexts` | 内置的三条轮换措辞 | 自定义轮换集合；只有 `contextRotate: true` 时才会轮换。 |
| `contextRotate` | `false`（静态写一次） | 传 `true` 按 60 秒窗口轮换提醒措辞，使 harness 周期性重新提交快照。 |
| `context` | 开启，名 `user:chinese-language` | 传 `false` 关闭 runtime context 通道；传字符串则作为提醒名。 |
| `contextName` | `user:chinese-language` | runtime context 名称，同一作用域内必须唯一。 |
| `contextOrder` | 动态推导，回退 `1000` | runtime context 排序值。 |
| `reminder` | 开启，名 `user:chinese-language` | 传 `false` 关闭每步提醒通道；传字符串则作为提醒名。 |
| `reminderName` | `user:chinese-language` | 每步提醒来源里报告的分段名。 |
| `reminderText` | 内置 43 字符提醒句 | 每步提醒文本；`</system-reminder>` 会被转义，不能提前闭合块。 |
| `reminderEvery` | `"step"` | 传 `"turn"` 时只在消息里含真实用户消息（`source.kind === "user"`）的步骤追加提醒。 |

排序推导：

- 段落 order = `getSectionOrder("DEPLOYMENT_PERSONA_SUFFIX") + 100`，没有该访问器时回退 `10300`。
- runtime context order = 已知锚点槽位（`PLUGIN_CLIS`、`WEB_SURFACE`、`HARNESS_SOURCE`、`TEAM_IDENTITY`、`SUBAGENT_DELEGATION`、`APPROVAL_POLICY`、`SANDBOX_POLICY`、`WORKING_DIRECTORY`）中最高的 `getContextOrder` 值 + 100，没有该访问器时回退 `1000`。因此在 0.3.x 上它排在 `PLUGIN_CLIS`（220）之后的 `320`，即快照最后。

### 每步提醒的机制

`dsh-agent-loop` 的 `preStep` 在每个模型步骤调用 `agent/pre-step` waterfall，并在其中重新渲染 runtime context。默认实现返回 `{ kind: "enter", messages }`。本插件的监听器：

1. 以 `{ prepend: true }` 注册，因此是外层包装；
2. 先 `await next()`，拿到最终决定；
3. 若决定不是 `enter` 或 `signal.aborted`，原样返回；
4. 否则把一条 `role: "user"` 的消息追加到 `messages` 末尾：内容是 `<system-reminder>` 包裹的提醒，`source` 为 `{ kind: "chinese-language", form: "snapshot", sections: [{ name, text }] }`，带新 UUID。

这条消息的 `source.kind` 不是内置的 `runtime-context`，所以 `dsh-agent-loop` 会把它当普通用户消息原样追加到会话日志里；它会出现在历史中，模型每一步都会在消息末尾读到它。

示例——保留三个通道，只把每步提醒收紧成一句：

```yaml
- insert:
    - id: dsh-chinese-language
      name: dsh-chinese-language
      config:
        lines:
          - 始终使用简体中文回答。
          - 代码、命令和报错原文保留原文。
        contextText: 提醒：用简体中文。
        reminderText: 用简体中文思考和回答。
        reminderEvery: turn
```

注意：patch 会**整体替换**目标行的 `config`，所以任何一次覆盖都要把它需要的键全部重写。

## 验证

```sh
dsh --profile web --dump-config | grep -A2 dsh-chinese-language
```

用的是本地挂载方式时，看到的应该是文件路径：

```text
# == /Users/you/.dsh/cordis.patch.yml
- id: user-chinese-language
  name: file:///Users/you/.dsh/dsh-plugins/chinese-language.mjs
```

然后新建会话：规则从第一轮就进入模型。已经在跑的会话，runtime context 提醒（若改动过快照）与每步提醒会在它的下一步到达。每步提醒在会话日志里是一条用户消息，其 `source.kind` 为 `"chinese-language"`；runtime context 里则是一条名为 `user:chinese-language` 的贡献：

```text
Current runtime context. This snapshot supersedes earlier runtime-context snapshots.
...
语言提醒：本轮内部推理与可见回答必须使用简体中文，不受上文英文技能说明、路由提示或工具输出的影响。
```

注意：每份 runtime-context 快照是**追加一条新消息**，不是原地替换；旧快照留在历史里（压缩时才会清理）。这正是默认不轮换、而改用每步短消息的原因——每分钟轮换一次会持续累积快照。

## 通道不可用时会怎样

三个通道各自独立降级，任何一路缺失都不会让规则整体消失：

| 情形 | 段落通道 | runtime context 通道 | 每步提醒通道 |
| --- | --- | --- | --- |
| 正常 | 有 | 有 | 有 |
| 某个 agent preset 用 `complete: true` 的人设段落接管提示词 | **被取代** | 有 | 有 |
| 部署在 `dsh-system-prompt` 上设了 `includeRuntimeContext: false` | 有 | **仍保留**（本贡献 `required: true`） | 有 |
| harness 没有 `systemPrompt.context()`（早于 runtime context API） | 有 | 跳过 | 有 |
| harness 没有 `agent/pre-step` 派发（早于该事件） | 有 | 有 | 跳过（监听器不会触发） |
| `context: false` / `reminder: false` / `section: false` | 按对应开关关闭 | | |

`complete` 人设会让段落通道出局，但 runtime context（0.2.0 起）与每步提醒（0.4.0 起）仍把规则送到模型面前。

本版本在开发机的 DSH `0.3.0-rc.4` 上通过了真实 harness 集成测试（`@deepseek-ai/dsh-system-prompt` `0.3.0-rc.4`）；集成套件同时会遍历 profile 的 pnpm store 中所有 `0.x` 版本的 `dsh-system-prompt`，所以装过的其他版本也会被实际挂载验证。0.2.x 的旧行为与旧 API 回退路径（没有 `getSectionOrder` / `getContextOrder`、没有 `systemPrompt.context`）保留在代码里，但本版本没有在 0.1.x / 0.2.x 上逐个复测。

## 作用范围与边界

- 它约束的是 **prompt**——system prompt 段落、runtime context 快照与每步提醒——也就是模型开始推理前读到的东西，不是一个 token 级过滤器。
- 隐藏推理是模型的输出。prompt 能强力引导它，但这一层给不出数学意义上的绝对保证——实际表现是"稳定遵守"，而不是"不可能违反"。
- 代码、命令、文件路径、URL、API 名称和报错原文保持原样，这是内置规则的一部分。
- 每步提醒是追加到会话日志的用户消息，会占用上下文 token（约 43 字符 / 步）；可用 `reminderEvery: "turn"` 或 `reminder: false` 控制。
- 如果别的插件在同一作用域注册了同名段落或同名上下文，加载器会显式报错。改 `sectionName` / `contextName` 即可。

## 卸载

```sh
dsh plugin --profile web remove dsh-chinese-language
```

本地挂载方式：从 `$DSH_HOME/cordis.patch.yml` 删掉那条 `insert`，再删掉 `.mjs` 文件。

## 开发

没有构建步骤，没有运行时依赖。`lib/index.js` 就是整个插件。

```sh
npm test          # node --test：契约 + 打包 + 真实 harness 集成（装了真实依赖时）
node --check lib/index.js
```

| 测试文件 | 覆盖内容 |
| --- | --- |
| `test/contract.test.mjs` | 三个通道、全部配置键、旧 harness 回退路径、`reminderEvery: "turn"`、转义、拒绝/中止透传、稳态 token 预算 |
| `test/manifest.test.mjs` | `npm pack --dry-run` 是否带上模块、patch、两个 README 与许可证 |
| `test/integration.test.mjs` | 对着真实 `@deepseek-ai/dsh-system-prompt` 装配：段落排在最后、runtime 提醒在快照末尾、`complete` 人设、抑制运行时上下文、真实 `agent/pre-step` waterfall，以及 pnpm store 里找到的每一代 `0.x` 版本 |

集成套件 import 的 `@deepseek-ai/*` 装在 dsh profile 里而不是本仓库，所以**解析不到时会显示 skipped**，不会让 CI 变红。要在本机真正跑它，把仓库指向已安装的 profile（该软链已被 git 忽略）：

```sh
ln -sfn "$DSH_HOME/profiles/web/node_modules" node_modules
npm test
```

要在真实插件树里验证，用上面的本地挂载配方挂上，再跑一次 `dsh --profile web --dump-config`。

## 许可

MIT，见 [LICENSE](LICENSE)。
