import assert from "node:assert/strict";
import test from "node:test";

import {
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
} from "../lib/index.js";

/** Resolve a registration's `text`, which may be a rotation function. */
function textOf(value) {
	return typeof value === "function" ? value() : value;
}

/** A stand-in prompt service; `context` is omitted to emulate older harnesses. */
function fakeContext(options = {}) {
	const calls = { sections: [], contexts: [] };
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
			SANDBOX_POLICY: 110
		})[position];
	}
	const ctx = {
		systemPrompt,
		effect: (callback) => {
			callback();
		}
	};
	return { ctx, calls };
}

test("plugin contract", () => {
	assert.equal(name, "chinese-language");
	assert.deepEqual(inject, ["systemPrompt"]);
});

test("registers one section and one runtime context by default", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {});
	assert.equal(calls.sections.length, 1);
	assert.equal(calls.contexts.length, 1);
	assert.equal(calls.sections[0].name, DEFAULT_SECTION_NAME);
	assert.equal(calls.sections[0].order, DEFAULT_ORDER);
	assert.equal(calls.contexts[0].name, DEFAULT_CONTEXT_NAME);
	assert.equal(calls.contexts[0].order, DEFAULT_CONTEXT_ORDER);
	assert.equal(calls.sections[0].text, DEFAULT_LINES.join("\n"));
	assert.ok(DEFAULT_CONTEXT_TEXTS.includes(textOf(calls.contexts[0].text)));
	assert.ok(calls.sections[0].text.includes("thinking"));
});

test("default text stays inside the token budget", () => {
	// The section is resent with every request, so its length is the plugin's
	// recurring prompt cost. 0.3.0 deliberately spends a few more characters than
	// the 0.2.0 pair (~99) to name the English sources that actually pull a
	// session off-language, and still stays far below a full instruction block.
	const steadyState = DEFAULT_LINES.join("\n").length + DEFAULT_CONTEXT_TEXT.length;
	assert.ok(steadyState <= 170, `steady-state prompt text grew to ${steadyState} characters`);
	assert.ok(DEFAULT_CONTEXT_TEXT.length < DEFAULT_LINES.join("\n").length);
});

test("the runtime reminder rotates so the harness re-commits it", () => {
	// `dsh-agent-loop` only writes a snapshot when the rendered text changed.
	// Rotation is what keeps the rule next to the live turn in a long session.
	const texts = DEFAULT_CONTEXT_TEXTS;
	assert.equal(new Set([0, 1, 2].map((index) => rotatingContextText(texts, index * ROTATION_WINDOW_MS))).size, texts.length);
	assert.equal(
		rotatingContextText(texts, 0),
		rotatingContextText(texts, ROTATION_WINDOW_MS - 1),
		"the wording must be stable inside one window"
	);
	assert.equal(rotatingContextText([], 0), DEFAULT_CONTEXT_TEXT);

	const { ctx, calls } = fakeContext();
	apply(ctx, {});
	assert.equal(typeof calls.contexts[0].text, "function");
});

test("contextRotate: false keeps the first wording static", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, { contextRotate: false });
	assert.equal(calls.contexts[0].text, DEFAULT_CONTEXT_TEXT);
});

test("works on a harness without the runtime-context API", () => {
	const { ctx, calls } = fakeContext({ withContext: false });
	apply(ctx, {});
	assert.equal(calls.sections.length, 1);
	assert.deepEqual(calls.contexts, []);
});

test("derives orders from the live registry when available", () => {
	const { ctx, calls } = fakeContext({ registry: true });
	apply(ctx, {});
	assert.equal(calls.sections[0].order, 10300);
	assert.equal(calls.contexts[0].order, 90);
	assert.equal(deriveSectionOrder(undefined), DEFAULT_ORDER);
	assert.equal(deriveContextOrder(undefined), DEFAULT_CONTEXT_ORDER);
	assert.equal(deriveContextOrder({ getContextOrder: () => 110 }), 100);
});

test("applies configuration overrides", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, {
		lines: ["只用中文。", "  ", 7],
		order: 20000,
		sectionName: "user:my-language",
		contextName: "user:my-language",
		contextOrder: 5,
		contextText: "提醒：用中文。"
	});
	assert.equal(calls.sections[0].text, "只用中文。");
	assert.equal(calls.contexts[0].text, "提醒：用中文。");
	assert.equal(calls.sections[0].order, 20000);
	assert.equal(calls.sections[0].name, "user:my-language");
	assert.equal(calls.contexts[0].order, 5);
});

test("a custom rotation set replaces the default wordings", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, { contextTexts: ["甲", "乙"] });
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

test("text wins over lines", () => {
	assert.equal(resolveConfig({ lines: ["忽略我。"], text: "只此一行。" }).text, "只此一行。");
	assert.equal(resolveConfig({ lines: [], text: "   " }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ lines: [] }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ contextText: "  " }).contextText, DEFAULT_CONTEXT_TEXT);
});

test("either channel can be disabled on its own", () => {
	const first = fakeContext();
	apply(first.ctx, { section: false });
	assert.deepEqual(first.calls.sections, []);
	assert.equal(first.calls.contexts.length, 1);

	const second = fakeContext();
	apply(second.ctx, { context: false });
	assert.equal(second.calls.sections.length, 1);
	assert.deepEqual(second.calls.contexts, []);
});

test("the historical `section` string key still names the section", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, { section: "user:legacy-name" });
	assert.equal(calls.sections[0].name, "user:legacy-name");
	assert.equal(calls.contexts[0].name, DEFAULT_CONTEXT_NAME);
});

test("unusable values fall back instead of failing the loader entry", () => {
	const { ctx, calls } = fakeContext();
	apply(ctx, { lines: [null, ""], order: Number.NaN, sectionName: "   ", contextOrder: "later" });
	assert.equal(calls.sections[0].text, DEFAULT_LINES.join("\n"));
	assert.equal(calls.sections[0].order, DEFAULT_ORDER);
	assert.equal(calls.sections[0].name, DEFAULT_SECTION_NAME);
	assert.equal(calls.contexts[0].order, DEFAULT_CONTEXT_ORDER);
});

test("channel toggles accept the values a YAML patch can produce", () => {
	const empty = fakeContext();
	apply(empty.ctx, { section: "", context: 0 });
	assert.equal(empty.calls.sections[0].name, DEFAULT_SECTION_NAME);
	assert.equal(empty.calls.sections.length, 1);
	assert.equal(empty.calls.contexts.length, 1);

	const untrue = fakeContext();
	apply(untrue.ctx, { section: "false", context: "false" });
	assert.equal(untrue.calls.sections[0].name, "false");
	assert.equal(untrue.calls.contexts[0].name, "false");
});

test("only strings and string arrays are accepted as text", () => {
	assert.equal(resolveConfig({ lines: "一行" }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ text: () => "一行" }).text, DEFAULT_LINES.join("\n"));
	assert.equal(resolveConfig({ contextText: 42 }).contextText, DEFAULT_CONTEXT_TEXT);
	assert.equal(resolveConfig({ contextTexts: [null, 7, ""] }).contextText, DEFAULT_CONTEXT_TEXT);
});
