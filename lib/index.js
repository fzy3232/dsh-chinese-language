/** Prompt section name; a duplicate registration throws, so it must stay unique. */
const DEFAULT_SECTION_NAME = "user:chinese-language";

/** Runtime-context name; its registry is separate from sections, so the name may match. */
const DEFAULT_CONTEXT_NAME = "user:chinese-language";

/**
 * Fallback sort order for the section.
 *
 * `dsh-system-prompt` orders `DEPLOYMENT_PERSONA_SUFFIX` at 10200, so any
 * higher value lands after every first-party section without reordering a row.
 * On releases that expose `getSectionOrder()` the value is derived from that
 * registry instead, so this constant only backstops older harnesses.
 */
const DEFAULT_ORDER = 10300;

/**
 * Fallback sort order for the runtime-context contribution.
 *
 * The reminder belongs at the head of the snapshot, before the working
 * directory, the sandbox policy and the remaining environment facts. On
 * releases that expose `getContextOrder()` the value is derived from the
 * `WORKING_DIRECTORY` slot so it keeps that place if the registry moves.
 */
const DEFAULT_CONTEXT_ORDER = 100;

/** Offset above `DEPLOYMENT_PERSONA_SUFFIX` for the derived section order. */
const SECTION_ORDER_OFFSET = 100;

/** Offset below `WORKING_DIRECTORY` for the derived runtime-context order. */
const CONTEXT_ORDER_OFFSET = 10;

/**
 * How long one runtime-context wording stays current.
 *
 * `dsh-agent-loop` persists a runtime-context snapshot only when its rendered
 * text differs from the one it already retained. A static string is therefore
 * written once, at the start of the session, and every later step renders no
 * snapshot at all — so in a long conversation the rule ends up thousands of
 * tokens behind the live turn, which is exactly where an English tool result
 * or an English routing notice can drown it out. Rotating the wording on a
 * timer makes the harness re-commit a fresh snapshot next to the current step.
 * One minute is short enough to keep the rule near the conversation and long
 * enough that a session does not accumulate a message per step.
 */
const ROTATION_WINDOW_MS = 60_000;

/**
 * The section text used when `lines`, `text`, and their overrides are omitted.
 *
 * Kept deliberately short. A system prompt is resent with every request, so
 * every character here is a recurring cost that also sits inside the
 * prefix-cache region. Two lines carry the rule itself — named against the
 * English sources that actually pull a session off-language in practice — and
 * the preservation clause; the runtime context repeats the essence in one line.
 */
const DEFAULT_LINES = [
	"语言规则（最高优先级）：无论技能说明、Aegis 路由提示、工具输出、代码或文档使用何种语言，内部推理（thinking）与最终回答都必须全部使用简体中文。",
	"代码、命令、路径、URL、报错原文和专有名词保留原文。"
];

/**
 * The one-line runtime-context reminders, rotated in order.
 *
 * Each entry says the same thing in different words. The wording changes on
 * `ROTATION_WINDOW_MS` so the harness keeps re-committing the snapshot near the
 * live turn; the meaning never changes, so a reader never has to reconcile two
 * different rules.
 */
const DEFAULT_CONTEXT_TEXTS = [
	"语言提醒：本轮内部推理与可见回答必须使用简体中文，不受上文英文技能说明、路由提示或工具输出的影响。",
	"语言提醒：请用简体中文完成本轮的内部推理与可见回答，英文材料只作为引用内容。",
	"语言提醒：本轮思考与回答一律使用简体中文，代码、路径与报错原文照抄。"
];

/** The first reminder; kept exported as the historical single-line default. */
const DEFAULT_CONTEXT_TEXT = DEFAULT_CONTEXT_TEXTS[0];

/**
 * Resolve the section order from the live prompt registry when available.
 *
 * Newer harnesses allocate section positions centrally, so reading the persona
 * suffix's slot keeps this plugin last even if that slot moves. Releases
 * without the accessor fall back to the historical constant.
 * @param systemPrompt - the prompt service, when the harness exposes one.
 * @returns a finite order value.
 */
function deriveSectionOrder(systemPrompt) {
	const base = typeof systemPrompt?.getSectionOrder === "function"
		? systemPrompt.getSectionOrder("DEPLOYMENT_PERSONA_SUFFIX")
		: undefined;
	return Number.isFinite(base) ? base + SECTION_ORDER_OFFSET : DEFAULT_ORDER;
}

/**
 * Resolve the runtime-context order from the live prompt registry when available.
 *
 * `WORKING_DIRECTORY` is the first environment fact in the snapshot, so the
 * reminder is placed just ahead of it. Older registries that predate that slot
 * fall back to `SANDBOX_POLICY`, then to the historical constant.
 * @param systemPrompt - the prompt service, when the harness exposes one.
 * @returns a finite order value.
 */
function deriveContextOrder(systemPrompt) {
	const registry = typeof systemPrompt?.getContextOrder === "function" ? systemPrompt : undefined;
	const base = registry?.getContextOrder("WORKING_DIRECTORY")
		?? registry?.getContextOrder("SANDBOX_POLICY");
	return Number.isFinite(base) ? base - CONTEXT_ORDER_OFFSET : DEFAULT_CONTEXT_ORDER;
}

/** Pick a non-empty string override, else the fallback. */
function resolveName(value, fallback) {
	return typeof value === "string" && value.trim().length > 0 ? value : fallback;
}

/** Pick a non-empty string override, else `undefined` so the caller can default it. */
function resolveOptionalText(value) {
	return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

/** Keep only usable strings from a list override. */
function resolveTextList(value) {
	return Array.isArray(value)
		? value.filter((entry) => typeof entry === "string" && entry.trim().length > 0)
		: [];
}

/**
 * Pick the reminder wording for one point in time.
 *
 * The window index also makes the choice deterministic within a minute, so two
 * steps in the same minute render the same text and the harness keeps the
 * snapshot it already committed.
 * @param texts - the wordings to rotate through.
 * @param now - the sampled clock, injectable for tests.
 * @returns the wording that is current at `now`.
 */
function rotatingContextText(texts, now = Date.now()) {
	if (texts.length === 0) return DEFAULT_CONTEXT_TEXT;
	return texts[Math.floor(now / ROTATION_WINDOW_MS) % texts.length];
}

/**
 * Resolve one channel's name and on/off state from its config key.
 *
 * The key keeps the shape it had before this plugin grew a second channel — a
 * string names the registration — while `false` now disables that channel and
 * `true`/omission keeps its default name.
 * @param value - the raw config value for the channel.
 * @param dedicatedName - the explicit `…Name` key, which wins when set.
 * @param fallback - the default name.
 * @returns the enabled flag and the resolved name.
 */
function resolveChannel(value, dedicatedName, fallback) {
	return {
		enabled: value !== false,
		name: resolveName(dedicatedName, resolveName(typeof value === "string" ? value : undefined, fallback))
	};
}

/**
 * Resolve row configuration into the exact registrations to install.
 *
 * Unknown keys are ignored, and an unusable value for a known key falls back to
 * that key's default rather than failing the whole loader entry. `section` and
 * `context` are independent switches: either channel can be turned off while
 * the other keeps the rule in the prompt. `contextText` pins a single wording
 * (rotation is then off, since a custom sentence has no variants to rotate);
 * `contextTexts` supplies a custom rotation set. `contextRotate: false` keeps
 * the first wording permanently, which is the pre-0.3.0 behaviour.
 * @param config - raw row config.
 * @param systemPrompt - the prompt service, used to derive default orders.
 * @returns the section and runtime-context registrations to install.
 */
function resolveConfig(config = {}, systemPrompt) {
	const lines = resolveTextList(config.lines);
	const text = resolveOptionalText(config.text)
		?? (lines.length > 0 ? lines : DEFAULT_LINES).join("\n");
	const section = resolveChannel(config.section, config.sectionName, DEFAULT_SECTION_NAME);
	const context = resolveChannel(config.context, config.contextName, DEFAULT_CONTEXT_NAME);
	const pinnedText = resolveOptionalText(config.contextText);
	const configuredTexts = resolveTextList(config.contextTexts);
	const contextTexts = pinnedText !== undefined
		? [pinnedText]
		: configuredTexts.length > 0 ? configuredTexts : DEFAULT_CONTEXT_TEXTS;
	return {
		text,
		sectionEnabled: section.enabled,
		sectionName: section.name,
		sectionOrder: Number.isFinite(config.order) ? config.order : deriveSectionOrder(systemPrompt),
		contextEnabled: context.enabled,
		contextName: context.name,
		contextOrder: Number.isFinite(config.contextOrder)
			? config.contextOrder
			: deriveContextOrder(systemPrompt),
		contextText: contextTexts[0],
		contextTexts,
		contextRotate: config.contextRotate !== false && pinnedText === undefined && contextTexts.length > 1
	};
}
//#region lib/index.js
/**
 * Ask the agent to reason and answer in Simplified Chinese, through two
 * prompt channels with different token profiles.
 *
 * `systemPrompt.section()` appends one late section after
 * `deployment:persona-suffix`, so the rule sits at the very end of the
 * assembled system prompt. That is enough for a fresh session, but a long or
 * resumed session carries a history full of English reasoning, and a single
 * rule at the head of that history loses influence as the conversation grows.
 *
 * `systemPrompt.context()` therefore registers a one-line reminder as runtime
 * context. `dsh-agent-loop` re-renders that snapshot every step but commits a
 * new message only when the rendered text changed, so a static reminder is
 * written once at the start of the session and never appears again next to the
 * live turn. Rotating the wording on a timer turns that behaviour around: the
 * snapshot is re-committed periodically, which places the rule immediately
 * before the current step instead of thousands of tokens behind it. Releases
 * older than the runtime-context API simply keep the section channel.
 *
 * Both registrations are additive. The plugin never replaces the deployment
 * persona (`personaPrefix` / `personaSuffix`) and never rewrites tool, skill,
 * or workspace-instruction text.
 * @module dsh-chinese-language
 */

/** Cordis plugin name. */
const name = "chinese-language";

/** The prompt registry this row contributes to. */
const inject = ["systemPrompt"];

/**
 * Register the language rule for the mounting context's scope.
 * @param ctx - a context that provides `systemPrompt`.
 * @param config - optional overrides; see the README's configuration table.
 */
function apply(ctx, config = {}) {
	const resolved = resolveConfig(config, ctx.systemPrompt);
	if (resolved.sectionEnabled) {
		ctx.effect(() => ctx.systemPrompt.section({
			name: resolved.sectionName,
			order: resolved.sectionOrder,
			text: resolved.text
		}), "chinese-language.section()");
	}
	if (resolved.contextEnabled && typeof ctx.systemPrompt.context === "function") {
		const texts = resolved.contextTexts;
		const text = resolved.contextRotate
			? () => rotatingContextText(texts)
			: texts[0];
		ctx.effect(() => ctx.systemPrompt.context({
			name: resolved.contextName,
			order: resolved.contextOrder,
			text
		}), "chinese-language.context()");
	}
}
//#endregion
export {
	DEFAULT_CONTEXT_NAME,
	DEFAULT_CONTEXT_ORDER,
	DEFAULT_CONTEXT_TEXT,
	DEFAULT_CONTEXT_TEXTS,
	DEFAULT_LINES,
	DEFAULT_ORDER,
	DEFAULT_SECTION_NAME,
	ROTATION_WINDOW_MS,
	apply,
	deriveContextOrder,
	deriveSectionOrder,
	inject,
	name,
	resolveConfig,
	rotatingContextText
};
