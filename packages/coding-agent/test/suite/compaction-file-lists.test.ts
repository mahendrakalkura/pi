import { type AssistantMessage, fauxAssistantMessage, type ToolResultMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import {
	type CompactionDetails,
	computeFileLists,
	createFileOps,
	MAX_FILE_LIST_ENTRIES,
} from "../../src/core/compaction/index.ts";
import { createHarness, type Harness } from "./harness.ts";

const usage = {
	input: 100,
	output: 10,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 110,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function assistant(harness: Harness, content: AssistantMessage["content"], timestamp: number): AssistantMessage {
	const model = harness.getModel();
	return {
		...fauxAssistantMessage(""),
		content,
		api: model.api,
		provider: model.provider,
		model: model.id,
		stopReason: content.some((block) => block.type === "toolCall") ? "toolUse" : "stop",
		usage,
		timestamp,
	};
}

/** Append one user turn that reads even-indexed and edits odd-indexed `files`. */
function seedTurn(harness: Harness, turn: number, files: string[], text = `turn ${turn}: please work on`): void {
	const timestamp = Date.now() - 100_000 + turn * 1000;
	harness.sessionManager.appendMessage({
		role: "user",
		content: [{ type: "text", text: files.length > 0 ? `${text} ${files.join(", ")}` : text }],
		timestamp,
	});
	if (files.length > 0) {
		const toolName = (index: number) => (index % 2 === 0 ? "read" : "edit");
		harness.sessionManager.appendMessage(
			assistant(
				harness,
				files.map((path, index) => ({
					type: "toolCall" as const,
					id: `call-${turn}-${index}`,
					name: toolName(index),
					arguments: { path },
				})),
				timestamp + 1,
			),
		);
		files.forEach((path, index) => {
			harness.sessionManager.appendMessage({
				role: "toolResult",
				toolCallId: `call-${turn}-${index}`,
				toolName: toolName(index),
				content: [{ type: "text", text: `contents of ${path}\n${"line\n".repeat(30 * (index + 1))}` }],
				isError: false,
				timestamp: timestamp + 2,
			} satisfies ToolResultMessage);
		});
	}
	harness.sessionManager.appendMessage(
		assistant(harness, [{ type: "text", text: `done with turn ${turn}` }], timestamp + 3),
	);
	harness.session.agent.state.messages = harness.sessionManager.buildSessionContext().messages;
}

describe("compaction file lists", () => {
	const harnesses: Harness[] = [];

	afterEach(() => {
		while (harnesses.length > 0) harnesses.pop()?.cleanup();
	});

	it("keeps the appended file lists bounded across compactions", async () => {
		const harness = await createHarness({ settings: { compaction: { keepRecentTokens: 1 } } });
		harnesses.push(harness);
		const pad = (index: number) => String(index).padStart(4, "0");
		const oldRead = Array.from({ length: 300 }, (_, index) => `/tmp/old/read-${pad(index)}.txt`);
		const oldModified = Array.from({ length: 250 }, (_, index) => `/tmp/old/modified-${pad(index)}.txt`);
		seedTurn(harness, 1, []);
		const keptId = harness.sessionManager.getEntries().at(-1)!.id;
		harness.sessionManager.appendCompaction("earlier summary", keptId, 100, {
			readFiles: oldRead,
			modifiedFiles: oldModified,
		} satisfies CompactionDetails);
		// Touching an old read file again makes it recent; the new paths are the most recent.
		seedTurn(harness, 2, ["src/new-read.ts", "src/new-edit.ts", oldRead[0]]);
		seedTurn(harness, 3, ["src/last.ts"]);
		harness.setResponses(Array.from({ length: 4 }, () => fauxAssistantMessage("summary")));

		const first = await harness.session.compact();
		const firstDetails = first.details as CompactionDetails;
		expect(firstDetails.readFiles).toHaveLength(MAX_FILE_LIST_ENTRIES);
		expect(firstDetails.modifiedFiles).toHaveLength(MAX_FILE_LIST_ENTRIES);
		expect(firstDetails.readFiles).toEqual(expect.arrayContaining(["src/new-read.ts", "src/last.ts", oldRead[0]]));
		expect(firstDetails.readFiles).not.toContain(oldRead[1]);
		expect(firstDetails.modifiedFiles).toContain("src/new-edit.ts");
		expect(firstDetails.readFiles).toEqual([...firstDetails.readFiles].sort());
		// 300 old + 2 new read-only files, 100 kept; 250 old + 1 new modified files, 100 kept.
		expect(first.summary).toContain("[202 older files omitted]\n</read-files>");
		expect(first.summary).toContain("[151 older files omitted]\n</modified-files>");

		seedTurn(harness, 4, ["src/after.ts"]);
		harness.setResponses(Array.from({ length: 4 }, () => fauxAssistantMessage("summary")));
		const second = await harness.session.compact();
		const secondDetails = second.details as CompactionDetails;
		expect(secondDetails.readFiles).toHaveLength(MAX_FILE_LIST_ENTRIES);
		expect(secondDetails.readFiles).toContain("src/after.ts");
		expect(second.summary.length).toBeLessThanOrEqual(first.summary.length + 100);
	});

	// earendil-works/pi#11297
	it("caps file lists by most recent touch, including branch-summary style input", () => {
		const fileOps = createFileOps();
		for (let index = 0; index < 150; index++) fileOps.read.add(`r${index}`);
		for (let index = 0; index < 120; index++) fileOps.edited.add(`e${index}`);
		for (let index = 0; index < 10; index++) fileOps.written.add(`w${index}`);
		const lists = computeFileLists(fileOps);
		expect(lists.readFiles).toHaveLength(MAX_FILE_LIST_ENTRIES);
		expect(lists.omittedReadFiles).toBe(50);
		expect(lists.readFiles).toContain("r149");
		expect(lists.readFiles).not.toContain("r0");
		expect(lists.modifiedFiles).toHaveLength(MAX_FILE_LIST_ENTRIES);
		expect(lists.omittedModifiedFiles).toBe(30);
		expect(lists.modifiedFiles).toEqual(expect.arrayContaining(["e119", "w0", "w9"]));
		expect(lists.modifiedFiles).not.toContain("e0");
	});
});
