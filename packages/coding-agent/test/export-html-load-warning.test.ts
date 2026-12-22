import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ENV_AGENT_DIR } from "../src/config.ts";
import { SessionManager } from "../src/core/session-manager.ts";
import { assistantMsg, userMsg } from "./utilities.ts";

const cliPath = resolve(__dirname, "../src/cli.ts");
// --import takes a module specifier, not a filesystem path.
const sourceResolverUrl = pathToFileURL(resolve(__dirname, "../src/experimental/source-resolver.ts")).href;
const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runCli(cwd: string, args: string[]): Promise<{ code: number | null; stderr: string }> {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(process.execPath, ["--import", sourceResolverUrl, cliPath, ...args], {
			cwd,
			env: { ...process.env, [ENV_AGENT_DIR]: join(cwd, "agent"), PI_OFFLINE: "1" },
			stdio: ["ignore", "ignore", "pipe"],
		});
		let stderr = "";
		child.stderr.on("data", (chunk: Buffer) => {
			stderr += chunk.toString();
		});
		child.on("error", reject);
		child.on("close", (code) => resolvePromise({ code, stderr }));
	});
}

// review-round5 R6: SessionManager printed the relink warning with console.warn while it opened the file. Since it
// keeps the warning for getLoadWarning(), `pi --export` of a damaged file printed nothing.
describe("pi --export of a damaged session file", () => {
	it("prints the warning about the relinked entries to stderr", async () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "pi-export-load-warning-")));
		tempDirs.push(dir);
		const session = SessionManager.create(dir, dir);
		session.appendMessage(userMsg("first"));
		session.appendMessage(assistantMsg("answer"));
		session.appendMessage(userMsg("second"));
		const file = session.getSessionFile()!;
		const lines = readFileSync(file, "utf8").trimEnd().split("\n");
		lines[2] = lines[2].slice(0, 30);
		writeFileSync(file, `${lines.join("\n")}\n`);
		const output = join(dir, "out.html");

		const result = await runCli(dir, ["--export", file, output]);

		expect(result.code).toBe(0);
		expect(existsSync(output)).toBe(true);
		expect(result.stderr).toContain(`Warning: Session file ${file} has damaged lines; relinked 1 entry`);
	}, 60_000);
});
