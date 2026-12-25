import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionManager } from "../../src/core/session-manager.ts";

describe("SessionManager.forkFrom on an older session", () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pi-fork-legacy-"));
	});

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
	});

	it("migrates a version 1 source before writing the fork", () => {
		// Version 1 entries have no ids. Copied as they are under a version 3 header, no migration would run on them.
		const source = join(dir, "legacy.jsonl");
		const lines = [
			{ type: "session", id: "legacy-session", timestamp: "2025-01-01T00:00:00Z", cwd: dir },
			{ type: "message", timestamp: "2025-01-01T00:00:01Z", message: { role: "user", content: "hi", timestamp: 1 } },
			{
				type: "message",
				timestamp: "2025-01-01T00:00:02Z",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "hello" }],
					api: "test",
					provider: "test",
					model: "test",
					usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
					stopReason: "stop",
					timestamp: 2,
				},
			},
		];
		const text = `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
		writeFileSync(source, text);

		const forked = SessionManager.forkFrom(source, dir, join(dir, "forks"));
		const entries = forked.getEntries();
		expect(entries.map((entry) => typeof entry.id)).toEqual(["string", "string"]);
		expect(entries.map((entry) => entry.parentId)).toEqual([null, entries[0].id]);
		expect(forked.buildSessionContext().messages).toHaveLength(2);
		const reopened = SessionManager.open(forked.getSessionFile()!);
		expect(reopened.getEntries()).toEqual(entries);
		expect(reopened.buildSessionContext().messages).toHaveLength(2);
		// The source is left as it was.
		expect(readFileSync(source, "utf8")).toBe(text);
	});
});
