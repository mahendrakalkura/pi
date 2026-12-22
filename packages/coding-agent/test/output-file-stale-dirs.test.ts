import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	rmSync,
	utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeOutputFile } from "../src/utils/output-files.ts";

let tempRoot: string;
let made = 0;

beforeEach(() => {
	tempRoot = mkdtempSync(join(tmpdir(), "pi-stale-output-dirs-"));
	for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, tempRoot);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(tempRoot, { recursive: true, force: true });
});

const DAY_AND_AN_HOUR_S = 25 * 60 * 60;

function startTime(pid: string): string {
	const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
	return stat
		.slice(stat.lastIndexOf(")") + 2)
		.split(" ")
		.at(22 - 3) as string;
}

/** A PID with no process: none is above the kernel's PID limit. */
function unusedPid(): number {
	const max = Number(readFileSync("/proc/sys/kernel/pid_max", "utf8"));
	for (let pid = max - 1; pid > 1; pid--) {
		if (!existsSync(`/proc/${pid}`)) return pid;
	}
	throw new Error("no unused PID");
}

/** An output directory as another process left it, last written more than a day ago unless `fresh`. */
function outputDir(fields: (string | number)[], fresh = false): string {
	const name = `pi-output-${fields.join("-")}-AbC${String(++made).padStart(3, "0")}`;
	const path = join(tempRoot, name);
	mkdirSync(path);
	if (!fresh) {
		const then = Date.now() / 1000 - DAY_AND_AN_HOUR_S;
		utimesSync(path, then, then);
	}
	return name;
}

// review-fixports F8: an output directory named only by its PID was removed when `kill(pid, 0)` failed. A Pi in a
// container that shares /tmp has a PID the host cannot see, so its live directory was removed under it, and a reused
// PID kept an ended process's directory forever.
describe.skipIf(process.platform !== "linux")("an output directory of another process", () => {
	type Identity = { pid: number; dead: number; boot: string; start: string; namespace: string };

	function identity(): Identity {
		return {
			pid: process.pid,
			dead: unusedPid(),
			boot: readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim().replaceAll("-", ""),
			start: startTime("self"),
			namespace: /^pid:\[(\d+)\]$/.exec(readlinkSync("/proc/self/ns/pid"))?.[1] as string,
		};
	}
	const later = (start: string) => String(Number(start) + 1);
	const other = (namespace: string) => String(Number(namespace) + 1);
	const OTHER_BOOT = "0".repeat(32);

	it.each<[string, (id: Identity) => (string | number)[], boolean]>([
		["is kept while its process runs", (id) => [id.pid, id.boot, id.start, id.namespace], true],
		[
			"is removed when its PID belongs to a later process",
			(id) => [id.pid, id.boot, later(id.start), id.namespace],
			false,
		],
		["is removed when its process has no /proc entry", (id) => [id.dead, id.boot, id.start, id.namespace], false],
		[
			"is kept when its process runs in another PID namespace, unseen here",
			(id) => [id.dead, id.boot, id.start, other(id.namespace)],
			true,
		],
		[
			"is kept when another PID namespace reuses the PID",
			(id) => [id.pid, id.boot, later(id.start), other(id.namespace)],
			true,
		],
		["is removed when it is from an earlier boot", (id) => [id.pid, OTHER_BOOT, id.start, id.namespace], false],
		[
			"is removed when it is from an earlier boot in another PID namespace",
			(id) => [id.pid, OTHER_BOOT, id.start, other(id.namespace)],
			false,
		],
	])("%s", async (_name, fields, kept) => {
		const id = identity();
		const name = outputDir(fields(id));

		await writeOutputFile("pi-test", ".log", "output");

		expect(existsSync(join(tempRoot, name))).toBe(kept);
	});

	it("is kept for a day after its last write, even when its process has ended", async () => {
		const id = identity();
		const name = outputDir([id.dead, id.boot, id.start, id.namespace], true);

		await writeOutputFile("pi-test", ".log", "output");

		expect(existsSync(join(tempRoot, name))).toBe(true);
	});

	it("names this process's own directory by PID, boot, start time and PID namespace", async () => {
		const id = identity();

		const path = await writeOutputFile("pi-test", ".log", "output");

		expect(basename(dirname(path))).toMatch(
			new RegExp(`^pi-output-${id.pid}-${id.boot}-${id.start}-${id.namespace}-[A-Za-z0-9]{6}$`),
		);
		expect(readdirSync(tempRoot)).toEqual([basename(dirname(path))]);
	});
});
