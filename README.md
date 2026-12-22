# dsh-chinese-language

Make a DeepSeek Harness (`dsh`) agent think and answer in Simplified Chinese — through a token-lean system-prompt section, a runtime-context reminder, and a **per-step** pre-step reminder, without touching the deployment persona.

English | [中文](README.zh.md)

---

## Why

DeepSeek Harness ships an English-first system prompt. The model's hidden reasoning follows that prompt, and the visible answer follows the reasoning, so unless something explicitly says otherwise a long session drifts into English.

Telling the agent "answer in Chinese" in every message works, but it is per-session, easy to forget, and gone the moment you resume in a new window. This plugin states the rule where the model always reads it.

## What it does

The plugin registers one rule through **three channels** with different token profiles and coverage:

| Channel | Where it lands | Default | Cost |
| --- | --- | --- | --- |
| System-prompt section `user:chinese-language`, order `10300` | after `deployment:persona-suffix` (order `10200`), i.e. the very end of the assembled system prompt | enabled, `interpolate: false` | Resent with every request; kept short for that reason |
| Runtime-context contribution `user:chinese-language`, derived order (highest known slot + 100) | the tail of the runtime snapshot the harness projects into the current request | enabled, `required: true`, **static** by default | Committed once, on the step its rendered text differs from the last committed snapshot |
| `agent/pre-step` reminder `user:chinese-language` | the end of **every step's** admitted messages, as a short `<system-reminder>` user message | enabled, appended every step | One ~43-character message per step |

Why three:

- A **fresh session** is covered by the section alone.
- A **long or resumed session** carries a history full of English reasoning, where a single rule at the head of that history loses influence.
- The gap found in 0.3.0: the harness commits a new runtime-context snapshot only when the rendered text **changed**, so a static reminder was in practice written once at session start and never reappeared at later steps.
- 0.4.0's `agent/pre-step` channel closes that gap directly: `dsh-agent-loop` dispatches an `agent/pre-step` waterfall for every model step, and this plugin subscribes with `prepend: true`, awaits `next()`, and appends the reminder to the end of that step's admitted messages. It **reappears on every model step**, regardless of snapshot caching, a `complete: true` persona, or suppressed runtime context.

Both registrations are purely additive: the plugin never replaces `personaPrefix` / `personaSuffix`, never rewrites a tool, skill, or workspace-instruction row, and never reorders a first-party section. They apply to the mounting scope: mounted at the root, every session and subagent that inherits it reads the rule.

Default texts:

```text
语言规则（最高优先级）：无论技能说明、Aegis 路由提示、工具输出、代码或文档使用何种语言，内部推理（thinking）与最终回答都必须全部使用简体中文。
代码、命令、路径、URL、报错原文和专有名词保留原文。
```

```text
语言提醒：本轮内部推理与可见回答必须使用简体中文，不受上文英文技能说明、路由提示或工具输出的影响。
```

Per-step reminder (43 characters):

```text
语言提醒：本轮内部推理与可见回答必须使用简体中文；代码、命令、路径、报错原文保留原文。
```

### Token budget

| Version | Steady-state default text |
| --- | --- |
| 0.1.0 (section only, four lines) | ~148 characters |
| 0.2.0 (two lines + one reminder line) | ~99 characters |
| 0.3.0 (strengthened lines + one reminder) | ~155 characters |
| 0.4.0 (106-char section + 49-char static runtime reminder + 43-char per-step reminder) | 155 characters in the prefix; a 43-character message per step |

The 0.4.0 trade-off is deliberate: to keep the rule next to the live turn on every step, it appends a very short user message to each model step by default. Cheaper combinations:

- `reminderEvery: "turn"` — remind only on steps that carry a real user message (`source.kind === "user"`), skipping tool-follow-up steps;
- `reminder: false` — turn off the per-step reminder, leaving the section and runtime context;
- `context: false` — turn off the runtime-context channel.

The runtime context is static (written once) by default; `contextRotate: true` enables a 60-second wording rotation, but every flip commits a whole new snapshot that stays in history, which is why it is not the default.

## Install

### 1. From GitHub (recommended)

```sh
dsh plugin --profile web add github:fzy3232/dsh-chinese-language
dsh web   # restart to apply, then start a new session
```

### 2. From npm, once published

```sh
dsh plugin --profile web add dsh-chinese-language
```

Either channel works the same way: the package declares `dsh.bundle.patch`, so `dsh plugin add` appends `dsh-chinese-language` to `dsh.profile.bundles`, and boot merges the bundled [`cordis.patch.yml`](cordis.patch.yml), which inserts the plugin row. No profile file is edited by hand.

Replace `web` with your profile name (`tui`, `headless`, ...) if you are not on the Web profile.

### 3. Single-file local mount (no package manager)

The plugin is one dependency-free ES module, so it also works as a local file.

```sh
mkdir -p "$DSH_HOME/dsh-plugins"
curl -fsSL -o "$DSH_HOME/dsh-plugins/chinese-language.mjs" \
  https://raw.githubusercontent.com/fzy3232/dsh-chinese-language/main/lib/index.js
```

Then add one `insert` to `$DSH_HOME/cordis.patch.yml` (create the file if it does not exist):

```yaml
- insert:
    - id: user-chinese-language
      name: ./dsh-plugins/chinese-language.mjs
```

## Upgrading

A GitHub dependency is pinned to the installed commit, so a running profile keeps the old build until you refresh it:

```sh
dsh plugin --profile web update dsh-chinese-language
dsh web   # restart the profile to load the new module
```

Already-running sessions keep the system prompt they were assembled with; after the restart the runtime-context reminder (if the snapshot changed) and the per-step reminder reach them on their next step.

## Configuration

Every field is optional. Unknown keys are ignored, and an unusable value falls back to that key's default instead of failing the loader entry.

| Key | Default | Meaning |
| --- | --- | --- |
| `lines` | the two built-in rules | Section lines, joined with newlines. Empty or non-string entries are dropped. |
| `text` | - | Replaces `lines` entirely when non-empty. Wins over `lines`. |
| `order` | derived, else `10300` | Section sort order. Anything above `10200` lands after the first-party sections. |
| `section` | enabled, named `user:chinese-language` | Either `false` to skip the section channel, or a string naming it. |
| `sectionName` | `user:chinese-language` | Section name. Must stay unique within the scope; a duplicate name throws. |
| `contextText` | - (one of the three built-ins or `contextTexts`) | Pins one reminder; setting it turns rotation off. |
| `contextTexts` | the three built-in wordings | A custom rotation set; only rotated when `contextRotate: true`. |
| `contextRotate` | `false` (written once) | `true` rotates the wording on a 60-second window so the harness periodically re-commits a snapshot. |
| `context` | enabled, named `user:chinese-language` | Either `false` to skip the runtime-context channel, or a string naming it. |
| `contextName` | `user:chinese-language` | Runtime-context name, unique within the scope. |
| `contextOrder` | derived, else `1000` | Runtime-context sort order. |
| `reminder` | enabled, named `user:chinese-language` | Either `false` to skip the per-step reminder, or a string naming it. |
| `reminderName` | `user:chinese-language` | Section name reported in the per-step reminder's source. |
| `reminderText` | the built-in 43-character line | Per-step reminder text; `</system-reminder>` is escaped so it cannot close the block early. |
| `reminderEvery` | `"step"` | `"turn"` appends the reminder only on steps whose messages include a real user message (`source.kind === "user"`). |

Order derivation:

- Section order = `getSectionOrder("DEPLOYMENT_PERSONA_SUFFIX") + 100`, falling back to `10300` without that accessor.
- Runtime-context order = the highest `getContextOrder` among the known anchors (`PLUGIN_CLIS`, `WEB_SURFACE`, `HARNESS_SOURCE`, `TEAM_IDENTITY`, `SUBAGENT_DELEGATION`, `APPROVAL_POLICY`, `SANDBOX_POLICY`, `WORKING_DIRECTORY`) + 100, falling back to `1000` without that accessor. On 0.3.x that is `320`, after `PLUGIN_CLIS` (220) — i.e. the end of the snapshot.

### How the per-step reminder works

`dsh-agent-loop`'s `preStep` calls the `agent/pre-step` waterfall every model step while rendering the runtime context. The default callback returns `{ kind: "enter", messages }`. This plugin's listener:

1. is registered with `{ prepend: true }`, so it wraps outermost;
2. awaits `next()` to get the final decision;
3. passes non-`enter` decisions and `signal.aborted` steps through untouched;
4. otherwise appends one `role: "user"` message to the end of `messages`: `<system-reminder>`-wrapped text, `source` = `{ kind: "chinese-language", form: "snapshot", sections: [{ name, text }] }`, with a fresh UUID.

That `source.kind` is not the built-in `runtime-context`, so `dsh-agent-loop` appends it verbatim to the session log as an ordinary user message; it stays in history and the model reads it at the end of the messages on every step.

Example — keep all three channels and tighten only the per-step reminder:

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

A patch replaces the targeted row's whole `config`, so restate every key the row needs whenever an override adds one.

## Verify

```sh
dsh --profile web --dump-config | grep -A2 dsh-chinese-language
```

For a local mount, look for your file path instead:

```text
# == /Users/you/.dsh/cordis.patch.yml
- id: user-chinese-language
  name: file:///Users/you/.dsh/dsh-plugins/chinese-language.mjs
```

Then start a new session: the rule reaches the model from the first turn. In a session that is already running, the runtime-context reminder (if its snapshot changed) and the per-step reminder arrive on its next step. The per-step reminder is a user message in the session log whose `source.kind` is `"chinese-language"`; the runtime-context snapshot carries a contribution named `user:chinese-language`:

```text
Current runtime context. This snapshot supersedes earlier runtime-context snapshots.
...
语言提醒：本轮内部推理与可见回答必须使用简体中文，不受上文英文技能说明、路由提示或工具输出的影响。
```

Note: each runtime-context snapshot is **appended as a new message**, not replaced in place; older snapshots stay in history until compaction. That is why rotation is off by default and the cheap per-step message is used instead — rotating every minute keeps accumulating snapshots.

## When a channel is unavailable

The three channels degrade independently. The rule never disappears because one of them is missing:

| Situation | Section channel | Runtime-context channel | Per-step reminder |
| --- | --- | --- | --- |
| Normal | yes | yes | yes |
| An agent preset claims the prompt with a `complete: true` persona section | **replaced** | yes | yes |
| Deployment sets `includeRuntimeContext: false` on `dsh-system-prompt` | yes | **kept** (this contribution is `required: true`) | yes |
| Harness without `systemPrompt.context()` (older than the runtime-context API) | yes | skipped | yes |
| Harness without an `agent/pre-step` dispatch (older than that event) | yes | yes | skipped (the listener never fires) |
| `context: false` / `reminder: false` / `section: false` | disabled per switch | | |

A `complete` persona takes the section channel out, but the runtime context (since 0.2.0) and the per-step reminder (since 0.4.0) still put the rule in front of the model.

This release passes the real-harness integration suite on the development machine's DSH `0.3.0-rc.4` (`@deepseek-ai/dsh-system-prompt` `0.3.0-rc.4`). The suite also walks every `0.x` release of `dsh-system-prompt` in the profile's pnpm store, so any other installed version is actually mounted and verified too. The older-API fallbacks (no `getSectionOrder` / `getContextOrder`, no `systemPrompt.context`) remain in the code, but this release has not been re-run release by release on 0.1.x / 0.2.x.

## Scope and limits

- This constrains the **prompt** — the system section, the runtime-context snapshot, and the per-step reminder — which is what the model reads before it starts reasoning. It is not a token-level filter.
- Hidden reasoning is model output. A prompt strongly steers it, but nothing at this layer can give a mathematical guarantee; expect the rule to hold in practice rather than absolutely.
- Code, commands, file paths, URLs, API names, and verbatim error text are meant to stay in their original form. That is part of the shipped rule.
- The per-step reminder is a user message appended to the session log and consumes context tokens (~43 characters per step); control it with `reminderEvery: "turn"` or `reminder: false`.
- If another plugin registers a section or a context with the same name in the same scope, the loader fails loudly. Change `sectionName` / `contextName` to resolve it.

## Uninstall

```sh
dsh plugin --profile web remove dsh-chinese-language
```

For a local mount, delete the `insert` entry from `$DSH_HOME/cordis.patch.yml` and remove the `.mjs` file.

## Development

There is no build step and no runtime dependency. `lib/index.js` is the whole plugin.

```sh
npm test          # node --test: contract + manifest + real-harness integration (when dependencies resolve)
node --check lib/index.js
```

| Suite | What it covers |
| --- | --- |
| `test/contract.test.mjs` | All three channels, every config key, older-harness fallbacks, `reminderEvery: "turn"`, escaping, reject/abort pass-through, the steady-state token budget |
| `test/manifest.test.mjs` | `npm pack --dry-run` carries the module, the patch, the READMEs and the license |
| `test/integration.test.mjs` | Assembles against the real `@deepseek-ai/dsh-system-prompt`: section last, reminder in the snapshot, `complete` persona, suppressed runtime context, a real `agent/pre-step` waterfall, and every `0.x` release found in the pnpm store |

The integration suite imports `@deepseek-ai/*`, which lives in a dsh profile rather than here, so it reports as **skipped** unless those packages resolve. To run it for real, point the checkout at an installed profile (the link is ignored by git):

```sh
ln -sfn "$DSH_HOME/profiles/web/node_modules" node_modules
npm test
```

To exercise it against a real tree, mount it with the local-mount recipe above and re-run `dsh --profile web --dump-config`.

## License

MIT. See [LICENSE](LICENSE).
