import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as plugin from "../lib/index.js";

/**
 * The harness this plugin plugs into lives in a dsh profile's node_modules,
 * not in this repository, so the suite below runs only where those packages
 * resolve; elsewhere it reports as skipped instead of failing. See
 * "Development" in the README for how to run it locally.
 */
const harness = await import("@deepseek-ai/dsh-system-prompt").then(
	async (systemPrompt) => ({
		Context: (await import("@deepseek-ai/cordis")).Context,
		Service: (await import("@deepseek-ai/cordis")).Service,
		SystemPrompt: systemPrompt.default,
		renderPrompt: systemPrompt.renderPrompt,
		renderContextSnapshot: systemPrompt.renderContextSnapshot
	}),
	() => undefined
);

/** `test` when a real harness is importable, `test.skip` when it is not. */
const suite = harness === undefined ? test.skip : test;

/**
 * `SystemPrompt` on 0.3.x injects `sessionProjections` and awaits one
 * registration in its init. Assembly without a Session never reads the
 * projection, so a minimal service is enough to mount the real prompt
 * registry in these tests.
 */
function projectionsStub() {
	return class SessionProjectionsStub extends harness.Service {
		constructor(ctx) {
			super(ctx, "sessionProjections");
		}
		async register() {
			return { stateOf: () => undefined, dispose: async () => {} };
		}
	};
}

/** Mount the real prompt registry and this plugin on a fresh context. */
async function mounted(config = {}, systemPromptConfig = { personaPrefix: "You are a test agent." }) {
	const ctx = new harness.Context();
	await ctx.plugin(projectionsStub(), {});
	await ctx.plugin(harness.SystemPrompt, systemPromptConfig);
	await ctx.plugin(plugin, config);
	return ctx;
}

/** Every `@deepseek-ai/dsh-system-prompt` release resolvable from here or a profile's pnpm store. */
function installedReleases() {
	const found = [];
	const seen = new Set();
	const add = (label, root) => {
		if (seen.has(label)) return;
		seen.add(label);
		found.push({ label, root });
	};
	const home = process.env.DSH_HOME ?? join(homedir(), ".dsh");
	const profiles = join(home, "profiles");
	let profileEntries = [];
	try {
		profileEntries = readdirSync(profiles);
	} catch {
		// No profiles on this machine.
	}
	for (const profile of profileEntries) {
		const store = join(profiles, profile, "node_modules", ".pnpm");
		let entries;
		try {
			entries = readdirSync(store);
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (!/^@deepseek-ai\+dsh-system-prompt@0\.\d+\.\d+/.test(entry)) continue;
			const version = entry.match(/dsh-system-prompt@([^_]+)/)?.[1] ?? entry;
			add(version, join(store, entry, "node_modules", "@deepseek-ai"));
		}
	}
	// The repository's own node_modules link (used to run this suite locally).
	const local = fileURLToPath(new URL("../node_modules/@deepseek-ai", import.meta.url));
	const localManifest = join(local, "dsh-system-prompt", "package.json");
	if (existsSync(localManifest)) {
		const version = JSON.parse(readFileSync(localManifest, "utf8")).version;
		add(version, local);
	}
	return found;
}

/** Whether a rendered snapshot carries the language reminder, whatever its wording. */
function hasReminder(snapshot) {
	return snapshot.includes("语言提醒：") && snapshot.includes("简体中文");
}

suite("real harness: the section lands last and the reminder reaches the runtime context", async () => {
	const ctx = await mounted();
	const assembly = await ctx.systemPrompt.assemble({});
	assert.equal(assembly.sections.at(-1).name, plugin.DEFAULT_SECTION_NAME);
	assert.ok(harness.renderPrompt(assembly).includes("语言规则"));
	assert.ok(hasReminder(harness.renderContextSnapshot(assembly)));
	assert.equal(assembly.contexts.at(-1).name, plugin.DEFAULT_CONTEXT_NAME);
});

suite("real harness: a complete preset section takes over the prompt but not the reminder", async () => {
	const ctx = await mounted({}, { personaPrefix: "deployment persona" });
	ctx.systemPrompt.section({
		name: "preset:persona",
		order: 0,
		text: "PRESET PERSONA",
		complete: true
	});
	const assembly = await ctx.systemPrompt.assemble({});
	assert.deepEqual(assembly.sections.map((section) => section.name), ["preset:persona"]);
	assert.ok(!harness.renderPrompt(assembly).includes("语言规则"));
	assert.ok(hasReminder(harness.renderContextSnapshot(assembly)));
});

suite("real harness: the required reminder survives a suppressed runtime context", async () => {
	const ctx = await mounted({}, {
		personaPrefix: "deployment persona",
		includeRuntimeContext: false
	});
	const assembly = await ctx.systemPrompt.assemble({});
	assert.ok(harness.renderPrompt(assembly).includes("语言规则"));
	assert.ok(hasReminder(harness.renderContextSnapshot(assembly)));
	assert.equal(assembly.contexts.at(-1).name, plugin.DEFAULT_CONTEXT_NAME);
});

suite("real harness: the pre-step reminder is appended through the event bus", async () => {
	const ctx = await mounted();
	const decision = { kind: "enter", messages: [] };
	const result = await ctx.waterfall(
		"agent/pre-step",
		{ signal: new AbortController().signal },
		() => Promise.resolve(decision)
	);
	assert.equal(result.kind, "enter");
	assert.equal(result.messages.length, 1);
	const reminder = result.messages[0];
	assert.equal(reminder.role, "user");
	assert.equal(reminder.source.kind, plugin.REMINDER_SOURCE_KIND);
	assert.equal(reminder.source.form, "snapshot");
	assert.deepEqual(reminder.source.sections, [{ name: plugin.DEFAULT_REMINDER_NAME, text: plugin.DEFAULT_REMINDER_TEXT }]);
	assert.ok(reminder.content[0].text.includes(plugin.DEFAULT_REMINDER_TEXT));

	// A rejected step stays rejected.
	const rejected = await ctx.waterfall(
		"agent/pre-step",
		{ signal: new AbortController().signal },
		() => Promise.resolve({ kind: "reject" })
	);
	assert.deepEqual(rejected, { kind: "reject" });
});

suite("real harness: English tool output triggers exactly one adaptive follow-up", async () => {
	const ctx = await mounted({ reminderEvery: "adaptive" });
	const agent = {};
	const step = n => ctx.waterfall("agent/pre-step", { agent, step: n, turn: 1 },
		async () => ({ kind: "enter", messages: [] }));
	assert.equal((await step(2)).messages.length, 0);
	ctx.emit("tools/result", { agent }, { content: [{ type: "text", text: "Read the repository metadata. ".repeat(10) }] });
	assert.match((await step(3)).messages[0].content[0].text, /英文资料/);
	assert.equal((await step(4)).messages.length, 0);
});

suite("real harness: every installed release still mounts every channel", async (t) => {
	const releases = installedReleases();
	if (releases.length === 0) {
		t.skip("no @deepseek-ai/dsh-system-prompt release found in a profile's pnpm store or node_modules");
		return;
	}
	for (const { label, root } of releases) {
		const release = await import(pathToFileURL(join(root, "dsh-system-prompt", "lib", "index.js")).href);
		const { Context, Service } = await import(pathToFileURL(join(root, "cordis", "lib", "index.js")).href);
		const ctx = new Context();
		class Stub extends Service {
			constructor(ctx) {
				super(ctx, "sessionProjections");
			}
			async register() {
				return { stateOf: () => undefined, dispose: async () => {} };
			}
		}
		await ctx.plugin(Stub, {});
		await ctx.plugin(release.default, { personaPrefix: "You are a test agent." });
		await ctx.plugin(plugin, {});
		const assembly = await ctx.systemPrompt.assemble({});
		assert.equal(assembly.sections.at(-1).name, plugin.DEFAULT_SECTION_NAME, `${label}: section not last`);
		assert.ok(release.renderPrompt(assembly).includes("语言规则"), `${label}: section channel lost`);
		assert.ok(hasReminder(release.renderContextSnapshot(assembly)), `${label}: reminder channel lost`);
		const decision = await ctx.waterfall(
			"agent/pre-step",
			{ signal: new AbortController().signal },
			() => Promise.resolve({ kind: "enter", messages: [] })
		);
		assert.equal(decision.messages.at(-1)?.source?.kind, plugin.REMINDER_SOURCE_KIND, `${label}: pre-step reminder lost`);
	}
});
