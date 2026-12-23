# Changelog

## 0.5.0

- Bundle enables adaptive reminders after Latin-heavy tool output, user input and at eight-step intervals. Direct API retains `step` by default.
- Deduplicate same-name reminders per decision. Preserve custom wording and technical literals. No translation service or response rewriting.

## 0.4.0

- **New default channel: a per-step reminder through `agent/pre-step`.**
  `dsh-agent-loop` dispatches an `agent/pre-step` waterfall on every model
  step and appends the returned messages to that step's admitted messages. The
  plugin now subscribes with `{ prepend: true }`, awaits `next()`, and appends
  one compact `<system-reminder>` user message (`~43` characters) to the end of
  `messages`. The reminder is therefore re-read on every step, next to the live
  turn, instead of only when a runtime-context snapshot happens to change. It
  passes `reject` decisions and aborted steps through untouched.
- The reminder message carries `source.kind = "chinese-language"`,
  `form = "snapshot"`, and `sections = [{ name, text }]`, mirroring the
  harness's own `latest-reminder` attribution. New config keys: `reminder`
  (`false` disables, a string names it), `reminderName`, `reminderText`, and
  `reminderEvery` (`"step"` default; `"turn"` only reminds steps that carry a
  real user message).
- **Runtime-context rotation is now opt-in** (`contextRotate` defaults to
  `false`). The previous release rotated by default; each new wording appends
  a whole new runtime-context snapshot to history, and the old snapshot is not
  replaced. The static default writes once, and the cheap per-step message
  keeps the rule current instead.
- Runtime-context order is derived from the highest known context slot in the
  live registry (`PLUGIN_CLIS` 220 on 0.3.x, so `320`), falling back to `1000`
  when the accessor is absent. The old code derived it from `WORKING_DIRECTORY`
  (falling back to `SANDBOX_POLICY`), which put it before the environment
  facts. The contribution is now `required: true`, so it survives a suppressed
  optional runtime context, and both section and context register with
  `interpolate: false` so `{{...}}` in text is kept literal.
- Reminder text is escaped so `</system-reminder>` cannot close the block
  early; `reminderEvery: "turn"` empties to no reminder when the step carries
  no `source.kind === "user"` message.
- Integration suite rewritten for DSH 0.3:
  `test/integration.test.mjs` imports `@deepseek-ai/dsh-system-prompt`,
  `@deepseek-ai/cordis`, stubs the `sessionProjections` service 0.3 injects,
  and checks the real `assemble()` output plus a real `agent/pre-step`
  waterfall. The old `test/rc2-integration.test.mjs` (0.1.x–0.2.x) was
  removed. The new suite walks every `0.x` `dsh-system-prompt` release in the
  profile's pnpm store.
- Verified on the development machine's DSH `0.3.0-rc.4`:
  `node --test test/` passes all suites (contract, manifest, and the real
  harness integration including `assemble()`, `complete` persona, suppressed
  runtime context, and the per-step waterfall).
- Also register the bundle-checkout convenience: `.gitignore` now ignores the
  `node_modules` symlink itself.

## 0.3.0

- **The reminder now reaches the live turn.** `dsh-agent-loop` re-renders the
  runtime context every step but commits a new message only when the rendered
  text changed, so the 0.2.0 reminder was written once at session start and
  never reappeared. In a long session it sat behind dozens of English tool
  results, skill descriptions and routing notices — the rule was present but
  out of reach, which is exactly how a session drifts back to English. The
  plugin now rotates the reminder wording on a 60-second window; the harness
  then re-commits a snapshot at the end of the current step's request.
- Strengthen the default text. The section now names the English sources that
  actually pull a session off-language (skill instructions, the Aegis routing
  notice, tool output, code, docs) and states that reasoning and answer stay in
  Simplified Chinese regardless.
- Place the reminder ahead of every environment fact. The derived context order
  now follows `WORKING_DIRECTORY` (falling back to `SANDBOX_POLICY`), so it no
  longer collides with the `WORKING_DIRECTORY` slot at 100 on 0.2.x harnesses.
- New configuration: `contextTexts` (custom rotation set), `contextText` now
  pins one wording and turns rotation off, `contextRotate: false` restores the
  0.2.x single-write behavior.
- Verified against `@deepseek-ai/dsh-system-prompt` `0.1.5-rc.2` through
  `0.2.1-rc.2`; both channels mount on each and the section stays last. The
  integration suite now also walks the 0.2.x releases.

## 0.2.0

- Register the rule as a **runtime-context contribution** as well as a
  system-prompt section, so a long or resumed session reads it next to the live
  conversation instead of only at session start. The snapshot is static, so the
  harness persists it once rather than re-writing it every step.
- Shorten the default text from four lines (~148 characters) to two lines plus a
  one-line reminder (~99 characters), and add a test that fails if that
  steady-state budget grows.
- Derive both orders from `getSectionOrder` / `getContextOrder` when the harness
  exposes them, falling back to the historical constants on older releases.
- Skip the runtime-context registration on harnesses without that API instead of
  failing the loader entry.
- `section` accepts `false` to disable a channel (a string still names it); add
  `sectionName`, `context`, `contextName`, `contextOrder` and `contextText`.
- Tests: contract coverage for both channels, the older-harness path and the
  token budget; a real-harness suite that skips when `@deepseek-ai/*` is not
  installed; a packaging test running `npm pack --dry-run`.
- Verified against every `@deepseek-ai/dsh-system-prompt` release installed on
  the development machine — `0.1.5-rc.2`, `0.1.5-rc.3`, `0.1.7-rc.1` and
  `0.1.7-rc.2` — where both channels mount and the section stays last. The same
  walk is part of the test suite, so a future release that moves the API fails
  locally instead of silently.

## 0.1.0

- First release: one late system-prompt section (`user:chinese-language`,
  order `10300`) appended after `deployment:persona-suffix`, mounted through
  `dsh.bundle.patch`.
