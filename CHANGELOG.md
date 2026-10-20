# Changelog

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
