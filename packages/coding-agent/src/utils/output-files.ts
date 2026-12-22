/**
 * Output files: files pi writes so the model can use output it was not shown in full, such as the
 * full text of truncated tool output, binary MCP resources, and images shown by codemode scripts.
 * Every output file is created here, so where they are stored can change in one place. They go to a
 * directory of this process inside the OS temp directory.
 */

import { randomBytes } from "node:crypto";
import {
	createWriteStream,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	rmSync,
	statSync,
	type WriteStream,
} from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Output can carry private data, so only the user may read the files. */
const OUTPUT_FILE_MODE = 0o600;

const OUTPUT_DIR_PREFIX = "pi-output-";
/** Output directories of ended processes are removed once they are this old. */
const STALE_OUTPUT_DIR_MS = 24 * 60 * 60 * 1000;
/** `<pid>-<boot>-<start>-<pidns>-<random>`: the fields of a Linux output directory's name after the prefix. */
const LINUX_OUTPUT_DIR_FIELDS = 5;
/** The field of `/proc/<pid>/stat` that holds the process's start time, counted from 1. */
const STAT_START_TIME_FIELD = 22;
/** The first field of `/proc/<pid>/stat` after the command name, counted from 1. */
const STAT_FIELD_AFTER_COMMAND = 3;

/**
 * What tells a Linux process apart from every other process that shares the temp directory: the boot, the process's
 * start time in clock ticks since that boot (field 22 of `/proc/<pid>/stat`), and its PID namespace.
 * `canCheckStartTimes` tells whether `/proc/<pid>` shows the processes of this PID namespace, so that the start time of
 * another process in it can be read there.
 */
type ProcessIdentity = { boot: string; start: string; namespace: string; canCheckStartTimes: boolean };

/** This process's output directory, per temp directory (the temp directory can change, as in tests). */
let outputDir: { base: string; dir: string } | undefined;

/**
 * This process's output directory, readable only by the user: `<tmp>/pi-output-<pid>-<boot>-<start>-<pidns>-<random>`
 * on Linux and `<tmp>/pi-output-<pid>-<random>` elsewhere. Output files are not directly in the temp directory, so a
 * command that reads `$TMPDIR/pi-bash-*` or `$TMPDIR/*` does not read the file its own output is being written to,
 * which grew without end (upstream #12516). Falls back to the temp directory itself when the directory cannot be
 * created; creating the file then reports why.
 */
function getOutputDir(): string {
	const base = tmpdir();
	if (outputDir?.base === base) return outputDir.dir;
	const identity = readOwnIdentity();
	const name = identity
		? `${OUTPUT_DIR_PREFIX}${process.pid}-${identity.boot}-${identity.start}-${identity.namespace}-`
		: `${OUTPUT_DIR_PREFIX}${process.pid}-`;
	let dir: string;
	try {
		dir = mkdtempSync(join(base, name));
	} catch {
		return base;
	}
	outputDir = { base, dir };
	removeStaleOutputDirs(base, dir, identity);
	return dir;
}

/** Remove output directories of processes that ended more than a day ago. Best effort. */
function removeStaleOutputDirs(base: string, own: string, identity: ProcessIdentity | undefined): void {
	let names: string[];
	try {
		names = readdirSync(base);
	} catch {
		return;
	}
	const now = Date.now();
	for (const name of names) {
		if (!name.startsWith(OUTPUT_DIR_PREFIX)) continue;
		const path = join(base, name);
		if (path === own || !hasEnded(name.slice(OUTPUT_DIR_PREFIX.length).split("-"), identity)) continue;
		try {
			if (now - statSync(path).mtimeMs < STALE_OUTPUT_DIR_MS) continue;
			rmSync(path, { recursive: true, force: true });
		} catch {
			// Another user's directory, or removed meanwhile.
		}
	}
}

/**
 * Whether the process named by an output directory (`fields`: the name after the prefix, split at `-`) has ended. On
 * Linux a PID alone does not tell: the PID may belong to a later process now, and a process in a container that shares
 * the temp directory has a PID in its own namespace that this process cannot see. So the process has ended only when
 * it ran in an earlier boot, or when it ran in this boot and PID namespace and `/proc/<pid>/stat` is missing or shows a
 * different start time. A directory of another PID namespace is kept while the boot lasts, and so is one of this PID
 * namespace when `/proc/<pid>` does not show this namespace's processes. A directory named with the Linux identity is
 * kept when this process cannot read its own, because its PID may belong to a namespace this process cannot see. A
 * directory named without the Linux identity falls back to signalling the PID.
 */
function hasEnded(fields: string[], identity: ProcessIdentity | undefined): boolean {
	const pid = Number(fields[0]);
	if (!Number.isInteger(pid) || pid <= 0) return false;
	if (fields.length !== LINUX_OUTPUT_DIR_FIELDS) return !isProcessAlive(pid);
	if (!identity) return false;
	const [, boot, start, namespace] = fields;
	if (boot !== identity.boot) return true;
	if (namespace !== identity.namespace || !identity.canCheckStartTimes) return false;
	return readStartTime(String(pid)) !== start;
}

/**
 * This process's identity on Linux, read from `/proc/self`, or undefined where `/proc` does not provide it. Start times
 * cannot be checked when `/proc/<pid>/stat` for this process's own PID shows another process than `/proc/self/stat`:
 * the PID namespace has no `/proc` of its own (`unshare --pid` without `--mount-proc`), so `/proc/<pid>` of another Pi
 * in it is not that Pi. The identity still names this process's directory, so a Pi outside the namespace keeps it.
 */
function readOwnIdentity(): ProcessIdentity | undefined {
	if (process.platform !== "linux") return undefined;
	try {
		const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim().replaceAll("-", "");
		const namespace = /^pid:\[(\d+)\]$/.exec(readlinkSync("/proc/self/ns/pid"))?.[1];
		const start = readStartTime("self");
		if (!/^[0-9a-f]+$/.test(boot) || !namespace || !start) return undefined;
		return { boot, start, namespace, canCheckStartTimes: readStartTime(String(process.pid)) === start };
	} catch {
		return undefined;
	}
}

/** The start time of a process from `/proc/<pid>/stat`, or undefined when it has no entry there. */
function readStartTime(pid: string): string | undefined {
	let stat: string;
	try {
		stat = readFileSync(`/proc/${pid}/stat`, "utf8");
	} catch {
		return undefined;
	}
	// The command name in field 2 can hold spaces and parentheses; the fields after its last `)` start at field 3.
	return stat
		.slice(stat.lastIndexOf(")") + 2)
		.split(" ")
		.at(STAT_START_TIME_FIELD - STAT_FIELD_AFTER_COMMAND);
}

function isProcessAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** A new, unused path: `<dir>/<prefix>-<random hex><extension>`. `extension` includes the dot. */
function createOutputFilePath(prefix: string, extension: string): string {
	return join(getOutputDir(), `${prefix}-${randomBytes(8).toString("hex")}${extension}`);
}

/** Write `data` to a new output file and return its path. */
export async function writeOutputFile(prefix: string, extension: string, data: string | Uint8Array): Promise<string> {
	const path = createOutputFilePath(prefix, extension);
	// `wx` never follows a link someone else placed at the path.
	await writeFile(path, data, { mode: OUTPUT_FILE_MODE, flag: "wx" });
	return path;
}

/** Where streamed output ended up: a complete file, or why it could not be saved. */
export type OutputFileResult = { kind: "saved"; path: string } | { kind: "failed"; error: string };

/**
 * An output file written while output streams in. Open and write failures (full disk, quota, unwritable
 * temp dir) never throw: they arrive later as stream events, and an unhandled one would crash the
 * process. The first failure drops the file instead, and `close()` reports why.
 */
export interface OutputFileStream {
	/** `saved` while writing has not failed; the file is complete only once `close()` resolves. */
	readonly result: OutputFileResult;
	write(data: string | Uint8Array): void;
	/** Flush and close the file. Never rejects. */
	close(): Promise<OutputFileResult>;
}

/** Open a new output file for streamed output. */
export function createOutputFileStream(prefix: string, extension: string): OutputFileStream {
	const path = createOutputFilePath(prefix, extension);
	const stream: WriteStream = createWriteStream(path, { mode: OUTPUT_FILE_MODE, flags: "wx" });
	let result: OutputFileResult = { kind: "saved", path };
	let opened = false;
	let removed: Promise<void> | undefined;
	stream.once("open", () => {
		opened = true;
	});
	stream.on("error", (cause) => {
		if (result.kind === "saved") result = { kind: "failed", error: cause.message };
		// A partial file would pass for the full output. A failed open (`wx` found a file) leaves
		// the path alone: whatever is there is not ours.
		if (opened) removed ??= rm(path, { force: true }).catch(() => {});
	});
	// `close`, not `finish`: closing the descriptor can still fail (delayed ENOSPC or EDQUOT on quota,
	// NFS or FUSE file systems), and that error comes after `finish`. It always comes before `close`.
	const closed = new Promise<void>((resolve) => stream.once("close", resolve));
	return {
		get result() {
			return result;
		},
		write(data) {
			// Not after a failure, and not after `close()`: a write after `end()` would fail the file.
			if (result.kind === "saved" && stream.writable) stream.write(data);
		},
		async close() {
			// A stream destroyed by an error is already closing; `end()` would do nothing.
			if (!stream.destroyed) stream.end();
			await closed;
			await removed;
			return result;
		},
	};
}
