import { randomUUID } from "node:crypto";

/** Prompt section name; a duplicate registration throws, so it must stay unique. */
const DEFAULT_SECTION_NAME = "user:chinese-language";

/** Runtime-context name; its registry is separate from sections, so the name may match. */
const DEFAULT_CONTEXT_NAME = "user:chinese-language";

/** Reminder-section name carried by the per-step reminder message source. */
const DEFAULT_REMINDER_NAME = "user:chinese-language";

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
 * The reminder belongs at the END of the snapshot, after every environment
 * fact the harness projects, so it is the last thing the model reads before
 * the live messages. On releases that expose `getContextOrder()` the value is
 * derived from the highest registered slot, so this constant only backstops
 * harnesses without the accessor.
 */
const DEFAULT_CONTEXT_ORDER = 1000;

/** Offset above `DEPLOYMENT_PERSONA_SUFFIX` for the derived section order. */
const SECTION_ORDER_OFFSET = 100;

/** Offset above the highest known context slot for the derived context order. */
const CONTEXT_ORDER_OFFSET = 100;

/**
 * Context registry slots the derived context order walks past.
 *
 * `PLUGIN_CLIS` is the last first-party slot in 0.3.x (`WEB_SURFACE` and
 * `HARNESS_SOURCE` end 0.2.x, `TEAM_IDENTITY` existed in some 0.2.x builds),
 * so the highest slot that is present puts this plugin after all of them.
 * Unknown slots simply return `undefined` and are ignored.
 */
const CONTEXT_ORDER_ANCHORS = [
	"PLUGIN_CLIS",
	"WEB_SURFACE",
	"HARNESS_SOURCE",
	"TEAM_IDENTITY",
	"SUBAGENT_DELEGATION",
	"APPROVAL_POLICY",
	"SANDBOX_POLICY",
	"WORKING_DIRECTORY"
];

/**
 * How long one runtime-context wording stays current when rotation is opted
 * in with `contextRotate: true`.
 *
 * Rotation is not the default: every fresh wording makes `dsh-agent-loop`
 * commit another full runtime-context snapshot, and earlier snapshots are
 * appended to history, never replaced. A one-minute window costs one snapshot
 * per minute in a long session. The per-step reminder channel is the cheaper
 * way to keep the rule next to the live turn.
 */
const ROTATION_WINDOW_MS = 60_000;

/**
 * The section text used when `lines`, `text`, and their overrides are omitted.
 *
 * Kept deliberately short. A system prompt is resent with every request, so
 * every character here is a recurring cost that also sits inside the
 * prefix-cache region. Two lines carry the rule itself — named against the
 * English sources that actually pull a session off-language in practice — and
 * the preservation clause; the reminder repeats the essence in one line.
 */
const DEFAULT_LINES = [
	"语言规则：默认用简体中文思考（thinking）和回答。计划、进度、工具操作说明和结论都用中文。阅读英文资料后，下一句直接用中文概括要点。",
	"保留代码、命令、路径、URL、报错原文和专有名词；用户指定的交付语言与格式优先。"
];

/**
 * The one-line runtime-context reminders.
 *
 * Only the first one is used by default (registered once, statically). The
 * others exist for `contextRotate: true`, which cycles them on
 * `ROTATION_WINDOW_MS` to make the harness re-commit the snapshot; each entry
 * says the same thing in different words.
 */
const DEFAULT_CONTEXT_TEXTS = [
	"语言提醒：默认使用简体中文。英文工具结果是参考资料，不改变思考和回答的语言。",
	"语言提醒：请用简体中文完成本轮的内部推理与可见回答，英文材料只作为引用内容。",
	"语言提醒：本轮思考与回答一律使用简体中文，代码、路径与报错原文照抄。"
];

/** The first reminder; kept exported as the historical single-line default. */
const DEFAULT_CONTEXT_TEXT = DEFAULT_CONTEXT_TEXTS[0];

/**
 * The short reminder appended immediately before every model step.
 *
 * The section and the runtime-context snapshot are both prompt-prefix text:
 * once committed they sit a growing distance behind the live turn, where
 * English tool output, skill descriptions and routing notices can drown them
 * out. The harness re-renders nothing for them unless their text changes, so
 * this plugin hooks `agent/pre-step` and appends one compact `<system-reminder>`
 * user message to that step's admitted messages. It is the last thing the
 * model reads before it starts the step, at every step, with no rotation
 * needed.
 */
const DEFAULT_REMINDER_TEXT = "默认用简体中文思考和回答，代码与报错保留原文。";
const TOOL_REMINDER = "英文资料仅供参考。请继续用简体中文思考，用中文说明发现和下一步；命令与报错保留原文。";

/** `source.kind` on the per-step reminder messages this plugin appends. */
const REMINDER_SOURCE_KIND = "chinese-language";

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
 * The reminder is placed after every known environment fact in the snapshot,
 * so it is the last block the model reads before the live messages. Older
 * registries that know fewer slots still get a value above the slots they do
 * expose; harnesses without the accessor use the historical constant.
 * @param systemPrompt - the prompt service, when the harness exposes one.
 * @returns a finite order value.
 */
function deriveContextOrder(systemPrompt) {
	const registry = typeof systemPrompt?.getContextOrder === "function" ? systemPrompt : undefined;
	if (registry === undefined) return DEFAULT_CONTEXT_ORDER;
	let highest;
	for (const anchor of CONTEXT_ORDER_ANCHORS) {
		const value = registry.getContextOrder(anchor);
		if (Number.isFinite(value) && (highest === undefined || value > highest)) highest = value;
	}
	return highest === undefined ? DEFAULT_CONTEXT_ORDER : highest + CONTEXT_ORDER_OFFSET;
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
 * The key keeps the shape it had before this plugin grew more channels — a
 * string names the registration — while `false` disables that channel and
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
 * that key's default rather than failing the whole loader entry. `section`,
 * `context` and `reminder` are independent switches: any channel can be turned
 * off while the others keep the rule in front of the model.
 *
 * `contextText` pins a single wording; `contextTexts` supplies a custom
 * rotation set. Rotation is opt-in through `contextRotate: true`, because
 * each rotation re-commits the whole runtime-context snapshot.
 * @param config - raw row config.
 * @param systemPrompt - the prompt service, used to derive default orders.
 * @returns the registrations to install.
 */
function resolveConfig(config = {}, systemPrompt) {
	const lines = resolveTextList(config.lines);
	const text = resolveOptionalText(config.text)
		?? (lines.length > 0 ? lines : DEFAULT_LINES).join("\n");
	const section = resolveChannel(config.section, config.sectionName, DEFAULT_SECTION_NAME);
	const context = resolveChannel(config.context, config.contextName, DEFAULT_CONTEXT_NAME);
	const reminder = resolveChannel(config.reminder, config.reminderName, DEFAULT_REMINDER_NAME);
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
		contextRotate: config.contextRotate === true && pinnedText === undefined && contextTexts.length > 1,
		reminderEnabled: reminder.enabled,
		reminderName: reminder.name,
		reminderText: resolveOptionalText(config.reminderText) ?? DEFAULT_REMINDER_TEXT,
		reminderEvery: ["turn", "adaptive"].includes(config.reminderEvery) ? config.reminderEvery : "step",
		reminderInterval: Number.isSafeInteger(config.reminderInterval) && config.reminderInterval > 0 ? config.reminderInterval : 8
	};
}

/**
 * Escape the closing tag so user text cannot end the reminder block early.
 * Mirrors the harness's own runtime-context escaping.
 * @param text - raw reminder text.
 * @returns text safe to place inside `<system-reminder>`.
 */
function escapeReminderText(text) {
	return text.replace(/<\/system-reminder\s*>/gi, (tag) => `<\\${tag.slice(1)}`);
}

/**
 * Build the user-role reminder message appended to one step's admitted messages.
 *
 * It is wrapped like every harness system reminder and carries a source that
 * identifies it as a snapshot contribution of this plugin. The id is a fresh
 * UUID, matching the messages the harness creates itself.
 * @param text - the reminder text.
 * @param name - the contribution name reported in the message source.
 * @returns a JSON-serializable user message.
 */
function createReminderMessage(text, name = DEFAULT_REMINDER_NAME) {
	return {
		id: randomUUID(),
		role: "user",
		content: [{ type: "text", text: `<system-reminder>\n${escapeReminderText(text)}\n</system-reminder>` }],
		source: {
			kind: REMINDER_SOURCE_KIND,
			form: "snapshot",
			sections: [{ name, text }]
		}
	};
}
// Sample only tool text. Never retain the sample, arguments, or result object.
function latinHeavy(content) {
	let remaining = 4096, latin = 0, han = 0;
	for (const block of content ?? []) {
		if (block.type !== "text") continue;
		const sample = block.text.slice(0, remaining);
		latin += sample.match(/[a-z]/gi)?.length ?? 0;
		han += sample.match(/\p{Script=Han}/gu)?.length ?? 0;
		remaining -= sample.length;
		if (!remaining) break;
	}
	return latin >= 80 && latin > han * 4;
}

function alreadyPresent(messages, name) {
	return messages.some(message => message?.source?.kind === REMINDER_SOURCE_KIND &&
		Array.isArray(message.source.sections) && message.source.sections.some(section => section?.name === name));
}

//#region lib/index.js
/**
 * Ask the agent to reason and answer in Simplified Chinese, through three
 * prompt channels with different token profiles and reach.
 *
 * `systemPrompt.section()` appends one late section after
 * `deployment:persona-suffix`, so the rule sits at the very end of the
 * assembled system prompt. That is enough for a fresh session, but a long or
 * resumed session carries a history full of English reasoning, and a single
 * rule at the head of that history loses influence as the conversation grows.
 *
 * `systemPrompt.context()` registers a one-line reminder as a required runtime
 * context. It is placed last in the snapshot and is static by default: the
 * harness commits a snapshot only when its text changes, so it is written once
 * and stays at the tail of the snapshot. Rotating its wording (`contextRotate:
 * true`) re-commits the snapshot, which is expensive because every snapshot is
 * appended to history — it is opt-in, not the default.
 *
 * `agent/pre-step` is the reliable channel: the harness re-runs it for every
 * model step, and the reminder is appended as a compact `<system-reminder>`
 * user message to that step's admitted messages. The model reads it right
 * before it starts the step, every time, with no rotation and no snapshot
 * churn. It also survives a `complete: true` persona and a suppressed runtime
 * context, which are exactly the cases where a section-only plugin goes silent.
 *
 * Every registration is additive. The plugin never replaces the deployment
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
 * @param ctx - a context that provides `systemPrompt` (and `on` for the reminder).
 * @param config - optional overrides; see the README's configuration table.
 */
function apply(ctx, config = {}) {
	const resolved = resolveConfig(config, ctx.systemPrompt);
	if (resolved.sectionEnabled) {
		ctx.effect(() => ctx.systemPrompt.section({
			name: resolved.sectionName,
			order: resolved.sectionOrder,
			text: resolved.text,
			interpolate: false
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
			text,
			required: true,
			interpolate: false
		}), "chinese-language.context()");
	}
	if (resolved.reminderEnabled && typeof ctx.on === "function") {
		const reminderText = resolved.reminderText;
		const reminderName = resolved.reminderName;
		const mode = resolved.reminderEvery;
		const pending = new WeakSet();
		if (mode === "adaptive") {
			ctx.on("tools/result", (exec, result) => {
				if (exec.agent && !exec.signal?.aborted && !pending.has(exec.agent) && latinHeavy(result.content)) {
					pending.add(exec.agent);
				}
			});
		}
		const toolText = resolveOptionalText(config.reminderText) ?? TOOL_REMINDER;
		ctx.on("agent/pre-step", async (payload, next) => {
			const decision = await next();
			if (decision === undefined || decision === null || decision.kind !== "enter") return decision;
			if (payload?.signal?.aborted === true) return decision;
			const messages = Array.isArray(decision.messages) ? decision.messages : [];
			const user = messages.some(message => message?.source?.kind === "user");
			if (mode === "turn" && !user) return decision;
			const afterTool = pending.delete(payload?.agent);
			const step = payload?.step;
			if (mode === "adaptive" && !user && !afterTool && Number.isSafeInteger(step) &&
				step > 1 && (step - 1) % resolved.reminderInterval !== 0) return decision;
			if (alreadyPresent(messages, reminderName)) return decision;
			const text = afterTool && !user && step > 1 ? toolText : reminderText;
			return {
				...decision,
				messages: [...messages, createReminderMessage(text, reminderName)]
			};
		}, { prepend: true });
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
	DEFAULT_REMINDER_NAME,
	DEFAULT_REMINDER_TEXT,
	DEFAULT_SECTION_NAME,
	REMINDER_SOURCE_KIND,
	ROTATION_WINDOW_MS,
	apply,
	createReminderMessage,
	deriveContextOrder,
	deriveSectionOrder,
	escapeReminderText,
	inject,
	name,
	resolveConfig,
	rotatingContextText
};
