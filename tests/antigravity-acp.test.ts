import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { PassThrough } from "node:stream";
import test from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { AcpClient } from "../src/agent/antigravity/acp-client.ts";

import { createAcpFrontendAgent, isLearnHarnessPermissionRequest } from "../src/agent/antigravity/acp-agent.ts";
import { resolveAntigravityBinary } from "../src/agent/antigravity/binary.ts";
import { inspectAntigravityInstallation } from "../src/agent/antigravity/installation.ts";
import { ANTIGRAVITY_MODELS, toAcpModelId } from "../src/agent/antigravity/provider.ts";
import { toAcpPromptBlocks } from "../src/agent/antigravity/transcript.ts";
import { ANTIGRAVITY_MINIMUM_VERSION } from "../src/core/contracts/antigravity.ts";

test("resolveAntigravityBinary finds agy.exe in Windows LOCALAPPDATA\\agy\\bin", () => {
	const target = "C:\\Users\\dev\\AppData\\Local\\agy\\bin\\agy.exe";
	const found = resolveAntigravityBinary({
		env: { PATH: "", LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local" },
		platform: "win32",
		homeDir: "C:\\Users\\dev",
		isExecutable: (p) => p === target,
	});
	assert.equal(found, target);
});

test("inspectAntigravityInstallation classifies version states", async () => {
	const missing = await inspectAntigravityInstallation(() => null);
	assert.equal(missing.state, "not-found");

	const ok = await inspectAntigravityInstallation(
		() => "/usr/local/bin/agy",
		async () => "1.5.20\n",
	);
	assert.equal(ok.state, "meets-minimum");
	assert.equal(ok.version, "1.5.20");
	assert.equal(ok.minimumVersion, ANTIGRAVITY_MINIMUM_VERSION);

	const old = await inspectAntigravityInstallation(
		() => "/usr/local/bin/agy",
		async () => "1.4.0\n",
	);
	assert.equal(old.state, "update-required");
	assert.equal(old.version, "1.4.0");
});

test("toAcpModelId maps base models and thinking levels cleanly", () => {
	assert.equal(toAcpModelId("gemini-4-neon", "low"), "gemini-4-neon-low");
	assert.equal(toAcpModelId("gemini-4-neon", "medium"), "gemini-4-neon-medium");
	assert.equal(toAcpModelId("gemini-4-neon", "xhigh"), "gemini-4-neon-xhigh");
	assert.equal(toAcpModelId("gemini-4-carbon", "xhigh"), "gemini-4-carbon-high");
	assert.equal(toAcpModelId("claude-sonnet-5-5", undefined), "claude-sonnet-5-5-medium");
	assert.equal(toAcpModelId("gemini-pro-orchestrator-neon", "high"), "gemini-pro-orchestrator-neon");
	assert.ok(ANTIGRAVITY_MODELS.some((m) => m.id === "gemini-4-neon"));
});

test("toAcpPromptBlocks preserves text and images", () => {
	const blocks = toAcpPromptBlocks([
		{
			role: "user",
			content: [
				{ type: "text", text: "What is in this diagram?" },
				{ type: "image", data: "AAAA", mimeType: "image/png" },
			],
			timestamp: 1,
		},
	]);
	assert.deepEqual(blocks, [
		{ type: "text", text: "What is in this diagram?" },
		{ type: "image", data: "AAAA", mimeType: "image/png" },
	]);
});

test("isLearnHarnessPermissionRequest approves only mcp_learnharness_* tools", () => {
	assert.equal(isLearnHarnessPermissionRequest({ toolCall: { name: "mcp_learnharness_ask_user_question" } }), true);
	assert.equal(isLearnHarnessPermissionRequest({ toolCall: { title: "Run mcp_learnharness_probe" } }), true);
	assert.equal(isLearnHarnessPermissionRequest({ toolCall: { name: "ls" } }), false);
	assert.equal(isLearnHarnessPermissionRequest({ toolCall: { name: "run_command", title: "Run shell" } }), false);
});

test("AcpClient replies to string and numeric Antigravity permission request IDs", async () => {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: () => true,
	});
	const client = new AcpClient(child as unknown as ChildProcessWithoutNullStreams, isLearnHarnessPermissionRequest);
	const replies: unknown[] = [];
	child.stdin.on("data", (chunk: Buffer) => replies.push(JSON.parse(chunk.toString())));
	try {
		for (const [id, title] of [["permission-1", "mcp_learnharness_problem"], [42, "Run shell"]]) {
			child.stdout.write(JSON.stringify({
				jsonrpc: "2.0", id, method: "session/request_permission",
				params: { toolCall: { title }, options: [
					{ kind: "allow_once", optionId: "allow" },
					{ kind: "reject_once", optionId: "reject" },
				] },
			}) + "\n");
		}
		await new Promise<void>(resolve => setImmediate(resolve));
		assert.deepEqual(replies, [
			{ jsonrpc: "2.0", id: "permission-1", result: { outcome: { outcome: "selected", optionId: "allow" } } },
			{ jsonrpc: "2.0", id: 42, result: { outcome: { outcome: "selected", optionId: "reject" } } },
		]);
	} finally {
		client.close();
		child.stdout.end();
		child.stderr.end();
	}
});

test("ACP keeps a successful Practice problem acknowledgement when pausing for the learner", { timeout: 5000 }, async () => {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: () => true,
	});
	let server: { url: string; headers: Array<{ name: string; value: string }> };
	let cancelled = false;
	const reply = (id: number, result: object) => {
		child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
	};
	child.stdin.on("data", (chunk: Buffer) => {
		const request = JSON.parse(chunk.toString());
		if (request.method === "initialize") reply(request.id, { protocolVersion: 1 });
		if (request.method === "session/new") {
			server = request.params.mcpServers[0];
			reply(request.id, { sessionId: "fixture" });
		}
		if (request.method === "session/set_model") reply(request.id, {});
		if (request.method === "session/cancel") cancelled = true;
		if (request.method === "session/prompt") {
			const headers = Object.fromEntries(server.headers.map(({ name, value }) => [name, value]));
			void fetch(server.url, {
				method: "POST",
				headers: { ...headers, "content-type": "application/json" },
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "problem", arguments: {} } }),
			}).then(async (response) => {
				assert.equal(response.status, 200);
				assert.equal((await response.json()).result.isError, false);
				reply(request.id, { stopReason: "end_turn" });
			}).catch(() => child.emit("exit", 1, null));
		}
	});
	const base = new Agent({
		streamFn: () => { throw new Error("Expected an ACP turn"); },
		initialState: {
			model: ANTIGRAVITY_MODELS[0]!,
			tools: [{
				name: "problem", label: "Problem", description: "Fixture practice problem",
				parameters: Type.Object({}),
				execute: async () => ({ content: [{ type: "text", text: "Problem posed." }], details: null }),
			}],
		},
	});
	const agent = createAcpFrontendAgent(base, { runAcp: () => child as unknown as ChildProcessWithoutNullStreams });
	try {
		await agent.prompt("Practice fixture");
		assert.equal(cancelled, true);
		assert.ok(agent.state.messages.some((message) => message.role === "toolResult" && message.toolName === "problem" && !message.isError));
	} finally {
		child.stdout.end();
		child.stderr.end();
	}
});
