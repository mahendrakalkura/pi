import { spawn } from "node:child_process";
import { once } from "node:events";
import type * as Fs from "node:fs";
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

/** What /proc shows this process, changed per test: the files read through these stand in for the real ones. */
const procfs = vi.hoisted(() => ({
	files: new Map<string, string>(),
	unreadable: new Set<string>(),
}));

vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof Fs>();
	const readFileSync = ((path: Fs.PathOrFileDescriptor, ...rest: unknown[]) => {
		const file = procfs.files.get(String(path));
		if (file !== undefined) return file;
		return (actual.readFileSync as (...args: unknown[]) => unknown)(path, ...rest);
	}) as typeof actual.readFileSync;
	const readlinkSync = ((path: Fs.PathLike, ...rest: unknown[]) => {
		if (procfs.unreadable.has(String(path))) {
			throw Object.assign(new Error(`EACCES: permission denied, readlink '${path}'`), { code: "EACCES" });
		}
		return (actual.readlinkSync as (...args: unknown[]) => unknown)(path, ...rest);
	}) as typeof actual.readlinkSync;
	return { ...actual, readFileSync, readlinkSync };
});

let tempRoot: string;
let made = 0;

beforeEach(() => {
	tempRoot = mkdtempSync(join(tmpdir(), "pi-stale-output-dirs-"));
	for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, tempRoot);
});

afterEach(() => {
	procfs.files.clear();
	procfs.unreadable.clear();
	vi.unstubAllEnvs();
	rmSync(tempRoot, { recursive: true, force: true });
});

const DAY_AND_AN_HOUR_S = 25 * 60 * 60;

/** Field 22 of `/proc/<pid>/stat`, the start time, counted in the fields after `<pid> (<comm>) `, which start at 3. */
const START_TIME_AFTER_COMMAND = 22 - 3;

/** The start time of a process, read after the PID and the command name from `/proc/<pid>/comm`. */
function startTime(pid: string): string {
	const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
	const prefix = `${pid === "self" ? process.pid : pid} (${comm(pid)}) `;
	if (!stat.startsWith(prefix)) throw new Error(`/proc/${pid}/stat does not start with ${JSON.stringify(prefix)}`);
	return stat.slice(prefix.length).split(" ")[START_TIME_AFTER_COMMAND] as string;
}

/** The command name of a process, as field 2 of `/proc/<pid>/stat` holds it between parentheses. */
function comm(pid: string): string {
	return readFileSync(`/proc/${pid}/comm`, "utf8").replace(/\n$/, "");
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

	// review-round5 R9: a directory named `pi-output-<pid>-<random>` by fork builds before 9cca1388f5 carries no
	// identity, so it keeps the earlier rule: kept while a process has its PID, removed a day after its last write when
	// none has.
	it("is kept when it is named by its PID alone and a process has that PID", async () => {
		const id = identity();
		const name = outputDir([id.pid]);

		await writeOutputFile("pi-test", ".log", "output");

		expect(existsSync(join(tempRoot, name))).toBe(true);
	});

	it("is removed when it is named by its PID alone and no process has that PID", async () => {
		const id = identity();
		const name = outputDir([id.dead]);
		const fresh = outputDir([id.dead], true);

		await writeOutputFile("pi-test", ".log", "output");

		expect(existsSync(join(tempRoot, name))).toBe(false);
		expect(existsSync(join(tempRoot, fresh))).toBe(true);
	});

	// review-round5 R8: without its own identity this process signalled the PID of every directory, so a host directory
	// whose PID a sandbox could not see was removed while its session ran.
	it("is kept when this process cannot read its own PID namespace", async () => {
		const id = identity();
		const name = outputDir([id.dead, id.boot, id.start, id.namespace]);
		procfs.unreadable.add("/proc/self/ns/pid");

		const path = await writeOutputFile("pi-test", ".log", "output");

		expect(basename(dirname(path))).toMatch(new RegExp(`^pi-output-${id.pid}-[A-Za-z0-9]{6}$`));
		expect(existsSync(join(tempRoot, name))).toBe(true);
	});

	/** Make /proc/<pid> of this process's PID show a later start time than /proc/self, as a parent namespace's /proc does. */
	function showAnotherProcessAtOwnPid(id: Identity): void {
		const stat = readFileSync("/proc/self/stat", "utf8");
		const fields = stat.slice(`${id.pid} (${comm("self")}) `.length).split(" ");
		fields[START_TIME_AFTER_COMMAND] = later(id.start);
		procfs.files.set(`/proc/${id.pid}/stat`, `${id.pid} (${comm("self")}) ${fields.join(" ")}`);
	}

	// review-round5 R8: in a PID namespace without its own /proc (`unshare --pid` without `--mount-proc`),
	// /proc/<pid> shows a process of the parent namespace, so a live directory of this namespace counted as ended.
	// review-round6 B1: this process still names its own directory with the identity /proc/self shows, so a host Pi
	// keeps it for the boot instead of signalling a PID of this namespace.
	it("is kept when /proc/<pid> of this process's PID shows another process", async () => {
		const id = identity();
		const name = outputDir([id.pid, id.boot, id.start, id.namespace]);
		showAnotherProcessAtOwnPid(id);

		const path = await writeOutputFile("pi-test", ".log", "output");

		expect(basename(dirname(path))).toMatch(
			new RegExp(`^pi-output-${id.pid}-${id.boot}-${id.start}-${id.namespace}-[A-Za-z0-9]{6}$`),
		);
		expect(existsSync(join(tempRoot, name))).toBe(true);
	});

	// review-round6 B1: /proc/<pid> of another Pi in this namespace is not that Pi, so a missing entry proves nothing.
	it("is kept when its process has no /proc entry while /proc/<pid> shows another namespace", async () => {
		const id = identity();
		const name = outputDir([id.dead, id.boot, id.start, id.namespace]);
		showAnotherProcessAtOwnPid(id);

		const path = await writeOutputFile("pi-test", ".log", "output");

		expect(basename(dirname(path))).toMatch(
			new RegExp(`^pi-output-${id.pid}-${id.boot}-${id.start}-${id.namespace}-[A-Za-z0-9]{6}$`),
		);
		expect(existsSync(join(tempRoot, name))).toBe(true);
	});

	// review-round5 R10: the command name in field 2 of /proc/<pid>/stat can hold spaces and parentheses, and a process
	// title sets it. A parser that cut at the first `)` would read another field as the start time of such a Pi and
	// remove its live directory.
	it("is kept while a process whose title holds spaces and parentheses runs, and removed after it ends", async () => {
		const title = "pi) (x) 1 2";
		const child = spawn(
			process.execPath,
			["-e", `process.title = ${JSON.stringify(title)}; setInterval(() => {}, 1000);`],
			{ stdio: "ignore" },
		);
		try {
			const pid = String(child.pid);
			await vi.waitFor(() => expect(comm(pid)).toBe(title), { timeout: 10_000 });
			const id = identity();
			const name = outputDir([pid, id.boot, startTime(pid), id.namespace]);

			await writeOutputFile("pi-test", ".log", "output");

			expect(existsSync(join(tempRoot, name))).toBe(true);

			const exited = once(child, "exit");
			child.kill("SIGKILL");
			await exited;
			const after = join(tempRoot, "after");
			mkdirSync(join(after, name), { recursive: true });
			const then = Date.now() / 1000 - DAY_AND_AN_HOUR_S;
			utimesSync(join(after, name), then, then);
			for (const variable of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(variable, after);

			await writeOutputFile("pi-test", ".log", "output");

			expect(existsSync(join(after, name))).toBe(false);
		} finally {
			child.kill("SIGKILL");
		}
	}, 30_000);
});
