import assert from "node:assert/strict";
import test from "node:test";

import {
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
} from "../lib/index.js";

/** A stand-in prompt service; `context` is omitted to emulate older harnesses. */
function fakeContext(options = {}) {
	const calls = { sections: [], contexts: [], listeners: [] };
	const systemPrompt = {
		section: (section) => {
			calls.sections.push(section);
			return () => {};
		}
	};
	if (options.withContext !== false) {
		systemPrompt.context = (context) => {
			calls.contexts.push(context);
			return () => {};
		};
	}
	if (options.registry === true) {
		systemPrompt.getSectionOrder = (position) => ({ DEPLOYMENT_PERSONA_SUFFIX: 10200 })[position];
		systemPrompt.getContextOrder = (position) => ({
			WORKING_DIRECTORY: 100,
			SANDBOX_POLICY: 110,
			APPROVAL_POLICY: 115,
			SUBAGENT_DELEGATION: 120,
			HARNESS_SOURCE: 200,
			WEB_SURFACE: 210,
			PLUGIN_CLIS: 220
		})[position];
	}
	const ctx = {
		systemPrompt,
		effect: (callback) => {
			callback();
		},
		on: (event, listener, listenerOptions) => {
			calls.listeners.push({ event, listener, options: listenerOptions });
			return () => {};
		}
	};
	return { ctx, calls };
}

/** A minimal admitted user message, as the agent loop would hand it over. */
function userMessage() {
	return {
		id: "message-1",
		role: "user",
		content: [{ type: "text", text: "hello" }],
		source: { kind: "user" }
	};
}

/** A runtime-context snapshot message, which the loop also passes to `pre-step`. */
function snapshotMessage() {
	return {
		id: "message-2",
		role: "user",
		content: [{ type: "text", text: "<system-reminder>runtime</system-reminder>" }],
		source: { kind: "runtime-context", form: "snapshot", sections: [{ name: "runtime", text: "runtime" }] }
	};
}

/** Call the registered `agent/pre-step` listener with a canned decision. */
async function runPreStep(listener, { decision = { kind: "enter", messages: [userMessage()] }, payload = {} } = {}) {
	return listener(payload, async () => decision);
}

test("plugin contract", () => {
	assert.equal(name, "chinese-language");
	assert.deepEqual(inject, ["systemPrompt"]);
});

test("registers one section, one runtime context and one pre-step reminder by default", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {});
	assert.equal(calls.sections.length, 1);
	assert.equal(calls.contexts.length, 1);
	assert.equal(calls.listeners.length, 1);
	assert.equal(calls.listeners[0].event, "agent/pre-step");
	assert.deepEqual(calls.listeners[0].options, { prepend: true });

	const section = calls.sections[0];
	assert.equal(section.name, DEFAULT_SECTION_NAME);
	assert.equal(section.order, DEFAULT_ORDER);
	assert.equal(section.interpolate, false);
	assert.equal(section.text, DEFAULT_LINES.join("\n"));
	assert.ok(section.text.includes("thinking"));

	const context = calls.contexts[0];
	assert.equal(context.name, DEFAULT_CONTEXT_NAME);
	assert.equal(context.order, DEFAULT_CONTEXT_ORDER);
	assert.equal(context.required, true);
	assert.equal(context.interpolate, false);
	assert.equal(context.text, DEFAULT_CONTEXT_TEXT);
});

test("the runtime context is static by default", () => {
	// Rotation re-commits the whole snapshot and every old snapshot stays in
	// history, so it is opt-in. The default context is a plain string.
	const { ctx, calls } = fakeContext();
	apply(ctx, {});
	assert.equal(typeof calls.contexts[0].text, "string");
});

test("the default text stays inside the token budget", () => {
	// The section and the context are prompt text, so their length is the
	// recurring prompt cost. The per-step reminder is deliberately tiny because
	// it lands in every step's messages.
	const steadyState = DEFAULT_LINES.join("\n").length + DEFAULT_CONTEXT_TEXT.length;
	assert.ok(steadyState <= 170, `steady-state prompt text grew to ${steadyState} characters`);
	assert.ok(DEFAULT_CONTEXT_TEXT.length < DEFAULT_LINES.join("\n").length);
	assert.ok(DEFAULT_REMINDER_TEXT.length <= 60, `per-step reminder grew to ${DEFAULT_REMINDER_TEXT.length} characters`);
	assert.ok(DEFAULT_REMINDER_TEXT.includes("简体中文"));
});

test("the pre-step reminder is appended last on every step", async () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {});
	const decision = { kind: "enter", messages: [userMessage(), snapshotMessage()] };
	const result = await runPreStep(calls.listeners[0].listener, { decision });
	assert.equal(result.kind, "enter");
	assert.equal(result.messages.length, 3);
	assert.deepEqual(result.messages.slice(0, 2), decision.messages, "earlier messages must be preserved");
	const reminder = result.messages[2];
	assert.equal(reminder.role, "user");
	assert.equal(typeof reminder.id, "string");
	assert.ok(reminder.id.length > 0);
	assert.equal(reminder.content.length, 1);
	assert.equal(reminder.content[0].type, "text");
	assert.equal(reminder.content[0].text, `<system-reminder>\n${DEFAULT_REMINDER_TEXT}\n</system-reminder>`);
	assert.equal(reminder.source.kind, REMINDER_SOURCE_KIND);
	assert.equal(reminder.source.form, "snapshot");
	assert.deepEqual(reminder.source.sections, [{ name: DEFAULT_REMINDER_NAME, text: DEFAULT_REMINDER_TEXT }]);
});

test("a step with no admitted messages still receives the reminder", async () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {});
	const result = await runPreStep(calls.listeners[0].listener, { decision: { kind: "enter", messages: [] } });
	assert.equal(result.messages.length, 1);
	assert.equal(result.messages[0].source.kind, REMINDER_SOURCE_KIND);
});

test("reminderEvery: 'turn' only reminds steps that carry a real user message", async () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, { reminderEvery: "turn" });
	const listener = calls.listeners[0].listener;

	const followUp = await runPreStep(listener, { decision: { kind: "enter", messages: [snapshotMessage()] } });
	assert.equal(followUp.messages.length, 1, "a tool-follow-up step must stay untouched");

	const newTurn = await runPreStep(listener, { decision: { kind: "enter", messages: [userMessage()] } });
	assert.equal(newTurn.messages.length, 2);
	assert.equal(newTurn.messages[1].source.kind, REMINDER_SOURCE_KIND);
});

test("the reminder passes rejections and aborted steps through untouched", async () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {});
	const listener = calls.listeners[0].listener;

	const rejected = { kind: "reject" };
	assert.equal(await runPreStep(listener, { decision: rejected }), rejected);

	const controller = new AbortController();
	controller.abort();
	const decision = { kind: "enter", messages: [userMessage()] };
	const aborted = await runPreStep(listener, { decision, payload: { signal: controller.signal } });
	assert.equal(aborted, decision);
});

test("the reminder channel is independently configurable", async () => {
	const off = fakeContext();
	apply(off.ctx, { reminder: false });
	assert.deepEqual(off.calls.listeners, []);

	const named = fakeContext();
	apply(named.ctx, { reminder: "user:my-reminder", reminderText: "用中文。" });
	assert.equal(named.calls.listeners.length, 1);
	const result = await runPreStep(named.calls.listeners[0].listener);
	assert.equal(result.messages[1].source.sections[0].name, "user:my-reminder");
	assert.equal(result.messages[1].content[0].text, "<system-reminder>\n用中文。\n</system-reminder>");
});

test("reminder text is escaped so it cannot close the system-reminder block", () => {
	const message = createReminderMessage("a </system-reminder> b");
	assert.ok(message.content[0].text.includes("<\\/system-reminder>"));
	assert.equal(escapeReminderText("</system-reminder >"), "<\\/system-reminder >");
});

test("rotatingContextText still works for opted-in rotation", () => {
	const texts = DEFAULT_CONTEXT_TEXTS;
	assert.equal(new Set([0, 1, 2].map((index) => rotatingContextText(texts, index * ROTATION_WINDOW_MS))).size, texts.length);
	assert.equal(
		rotatingContextText(texts, 0),
		rotatingContextText(texts, ROTATION_WINDOW_MS - 1),
		"the wording must be stable inside one window"
	);
	assert.equal(rotatingContextText([], 0), DEFAULT_CONTEXT_TEXT);

	const { ctx, calls } = fakeContext();
	apply(ctx, { contextRotate: true });
	assert.equal(typeof calls.contexts[0].text, "function");
});

test("contextRotate: false and the default both keep the first wording static", () => {
	const explicit = fakeContext();
	apply(explicit.ctx, { contextRotate: false });
	assert.equal(explicit.calls.contexts[0].text, DEFAULT_CONTEXT_TEXT);

	const implicit = fakeContext();
	apply(implicit.ctx, { contextTexts: ["甲", "乙"] });
	assert.equal(implicit.calls.contexts[0].text, "甲");
});

test("a custom rotation set replaces the default wordings when rotation is on", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, { contextTexts: ["甲", "乙"], contextRotate: true });
	const text = calls.contexts[0].text;
	// The harness calls the registered provider with an assembly context, so the
	// clock is what selects the wording; pin it instead of passing an argument.
	const realNow = Date.now;
	try {
		Date.now = () => 0;
		assert.equal(text(), "甲");
		Date.now = () => ROTATION_WINDOW_MS;
		assert.equal(text(), "乙");
	} finally {
		Date.now = realNow;
	}
});

test("works on a harness without the runtime-context API", () => {
	const { ctx, calls } = fakeContext({ withContext: false });
	apply(ctx, {});
	assert.equal(calls.sections.length, 1);
	assert.deepEqual(calls.contexts, []);
	assert.equal(calls.listeners.length, 1, "the reminder channel does not depend on systemPrompt.context()");
});

test("derives orders from the live registry when available", () => {
	const { ctx, calls } = fakeContext({ registry: true });
	apply(ctx, {});
	assert.equal(calls.sections[0].order, 10300);
	// Highest registered slot (PLUGIN_CLIS 220) plus the offset.
	assert.equal(calls.contexts[0].order, 320);
	assert.equal(deriveSectionOrder(undefined), DEFAULT_ORDER);
	assert.equal(deriveContextOrder(undefined), DEFAULT_CONTEXT_ORDER);
	// A registry that only knows the older slots still lands above them.
	assert.equal(deriveContextOrder({ getContextOrder: (slot) => ({ WORKING_DIRECTORY: 100, SANDBOX_POLICY: 110 })[slot] }), 210);
	assert.equal(deriveContextOrder({ getContextOrder: () => 110 }), 210);
});

test("applies configuration overrides", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {
		lines: ["只用中文。", "  ", 7],
		order: 20000,
		sectionName: "user:my-language",
		contextName: "user:my-language",
		contextOrder: 5,
		contextText: "提醒：用中文。",
		reminderName: "user:my-reminder",
		reminderText: "用中文。",
		reminderEvery: "turn"
	});
	assert.equal(calls.sections[0].text, "只用中文。");
	assert.equal(calls.contexts[0].text, "提醒：用中文。");
	assert.equal(calls.sections[0].order, 20000);
	assert.equal(calls.sections[0].name, "user:my-language");
	assert.equal(calls.contexts[0].order, 5);
	assert.equal(calls.contexts[0].name, "user:my-language");
	assert.equal(calls.contexts[0].required, true);
	assert.equal(calls.listeners.length, 1);
});

test("text wins over lines", () => {
	assert.equal(resolveConfig({ lines: ["忽略我。"], text: "只此一行。" }).text, "只此一行。");
	assert.equal(resolveConfig({ lines: [], text: "   " }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ lines: [] }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ contextText: "  " }).contextText, DEFAULT_CONTEXT_TEXT);
});

test("every channel can be disabled on its own", () => {
	const first = fakeContext();
	apply(first.ctx, { section: false });
	assert.deepEqual(first.calls.sections, []);
	assert.equal(first.calls.contexts.length, 1);
	assert.equal(first.calls.listeners.length, 1);

	const second = fakeContext();
	apply(second.ctx, { context: false });
	assert.equal(second.calls.sections.length, 1);
	assert.deepEqual(second.calls.contexts, []);
	assert.equal(second.calls.listeners.length, 1);

	const third = fakeContext();
	apply(third.ctx, { reminder: false });
	assert.equal(third.calls.sections.length, 1);
	assert.equal(third.calls.contexts.length, 1);
	assert.deepEqual(third.calls.listeners, []);
});

test("the historical `section` string key still names the section", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, { section: "user:legacy-name" });
	assert.equal(calls.sections[0].name, "user:legacy-name");
	assert.equal(calls.contexts[0].name, DEFAULT_CONTEXT_NAME);
	assert.equal(calls.listeners.length, 1);
});

test("unusable values fall back instead of failing the loader entry", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {
		lines: [null, ""],
		order: Number.NaN,
		sectionName: "   ",
		contextOrder: "later",
		reminderText: 42,
		reminderEvery: "sometimes"
	});
	assert.equal(calls.sections[0].text, DEFAULT_LINES.join("\n"));
	assert.equal(calls.sections[0].order, DEFAULT_ORDER);
	assert.equal(calls.sections[0].name, DEFAULT_SECTION_NAME);
	assert.equal(calls.contexts[0].order, DEFAULT_CONTEXT_ORDER);
	assert.equal(calls.listeners.length, 1);
	const result = resolveConfig({ reminderText: 42, reminderEvery: "sometimes" });
	assert.equal(result.reminderText, DEFAULT_REMINDER_TEXT);
	assert.equal(result.reminderEvery, "step");
});

test("channel toggles accept the values a YAML patch can produce", () => {
	const empty = fakeContext();
	apply(empty.ctx, { section: "", context: 0 });
	assert.equal(empty.calls.sections[0].name, DEFAULT_SECTION_NAME);
	assert.equal(empty.calls.sections.length, 1);
	assert.equal(empty.calls.contexts.length, 1);
	assert.equal(empty.calls.listeners.length, 1);

	const untrue = fakeContext();
	apply(untrue.ctx, { section: "false", context: "false", reminder: "false" });
	assert.equal(untrue.calls.sections[0].name, "false");
	assert.equal(untrue.calls.contexts[0].name, "false");
	assert.equal(untrue.calls.listeners.length, 1);
});

test("only strings and string arrays are accepted as text", () => {
	assert.equal(resolveConfig({ lines: "一行" }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ text: () => "一行" }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ contextText: 42 }).contextText, DEFAULT_CONTEXT_TEXT);
	assert.equal(resolveConfig({ contextTexts: [null, 7, ""] }).contextText, DEFAULT_CONTEXT_TEXT);
	assert.equal(resolveConfig({ reminderText: "   " }).reminderText, DEFAULT_REMINDER_TEXT);
});
