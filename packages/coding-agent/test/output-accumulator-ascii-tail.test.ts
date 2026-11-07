import { describe, expect, it, vi } from "vitest";

// Output files kept in memory: the tests compare snapshots, which name the file, and leave nothing in the temp directory.
vi.mock("../src/utils/output-files.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../src/utils/output-files.ts")>();
	return {
		...actual,
		createOutputFileStream: () => {
			const result = { kind: "saved" as const, path: "output.log" };
			return { result, write: () => {}, close: async () => result };
		},
	};
});

import { OutputAccumulator } from "../src/core/tools/output-accumulator.ts";
import { truncateTail } from "../src/core/tools/truncate.ts";

describe("OutputAccumulator.snapshot", () => {
	/** A deterministic pseudo-random sequence (mulberry32), so a failure can be reproduced. */
	function random(seed: number): () => number {
		let a = seed;
		return () => {
			a = (a + 0x6d2b79f5) | 0;
			let t = Math.imul(a ^ (a >>> 15), 1 | a);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}

	function lines(count: number, width: number, extra = ""): string {
		let text = "";
		for (let i = 0; i < count; i++) text += `line ${i} ${"x".repeat(width)}${i % 97 === 0 ? extra : ""}\n`;
		return text;
	}

	/** The output in pieces: one, of 256 KB (a pipe's reads), or of random sizes cut anywhere, inside characters too. */
	function chunkings(bytes: Buffer): Buffer[][] {
		const fixed: Buffer[] = [];
		for (let at = 0; at < bytes.length; at += 256 * 1024) fixed.push(bytes.subarray(at, at + 256 * 1024));
		const next = random(bytes.length);
		const varied: Buffer[] = [];
		for (let at = 0; at < bytes.length; ) {
			const size = next() < 0.3 ? Math.floor(next() * 64) + 1 : Math.floor(next() * 300 * 1024) + 1;
			varied.push(bytes.subarray(at, at + size));
			at += size;
		}
		return [[bytes], fixed, varied];
	}

	// The tail kept for a command's output is the same however the output arrives, and what truncating all of it keeps.
	it.each([
		["ASCII, cut by bytes", lines(40_000, 70)],
		["ASCII, cut by lines", lines(40_000, 5)],
		["non-ASCII now and then", lines(40_000, 70, "é😀")],
		["ASCII, then a non-ASCII end", `${lines(20_000, 70)}${lines(10, 70, "日本語")}`],
		["ASCII without a final newline", `${lines(20_000, 70)}no newline at the end`],
		["one long last line", `${lines(5_000, 70)}${"z".repeat(300 * 1024)}`],
	])("%s", (_name, text) => {
		const bytes = Buffer.from(text, "utf-8");
		const expected = truncateTail(text);
		for (const chunks of chunkings(bytes)) {
			const output = new OutputAccumulator();
			for (const chunk of chunks) output.append(chunk);
			output.finish();
			const { content, truncation } = output.snapshot();
			output.closeTempFile();
			if (!expected.lastLinePartial) expect(content).toBe(expected.content);
			expect(truncation.totalLines).toBe(expected.totalLines);
			expect(truncation.totalBytes).toBe(expected.totalBytes);
			expect(truncation.truncated).toBe(expected.truncated);
		}
	});

	it("keeps the same tail with ASCII chunks larger than the rolling window as with small ones", () => {
		const text = lines(30_000, 70);
		const bytes = Buffer.from(text, "utf-8");
		const results = chunkings(bytes).map((chunks) => {
			const output = new OutputAccumulator();
			for (const chunk of chunks) output.append(chunk);
			output.finish();
			const snapshot = output.snapshot();
			output.closeTempFile();
			return { snapshot, lastLineBytes: output.getLastLineBytes() };
		});
		for (const result of results.slice(1)) expect(result).toEqual(results[0]);
	});
});
