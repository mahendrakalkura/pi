interface StdoutTakeoverState {
	rawStdoutWrite: (chunk: string, callback?: (error?: Error | null) => void) => boolean;
	rawStderrWrite: (chunk: string, callback?: (error?: Error | null) => void) => boolean;
	originalStdoutWrite: typeof process.stdout.write;
	/** Console methods replaced while stdout is taken over, to put back at the end. */
	originalConsoleMethods: Map<string, unknown>;
}

/**
 * The console methods that print to stdout on Bun without calling `process.stdout.write`
 * (https://github.com/oven-sh/bun/issues/47982). Node's console calls the replaced `process.stdout.write`, so its
 * output goes to stderr; on Bun it went straight to fd 1, into the JSON stream. `trace` and Bun's `write` print to fd 1
 * too and are replaced separately. Bun's time* methods already print to stderr; count/countReset and the group methods
 * are replaced together so their state stays in one console.
 */
const BUN_STDOUT_CONSOLE_METHODS = [
	"log",
	"info",
	"debug",
	"dir",
	"dirxml",
	"table",
	"count",
	"countReset",
	"group",
	"groupCollapsed",
	"groupEnd",
] as const;

let stdoutTakeoverState: StdoutTakeoverState | undefined;

const RAW_STDOUT_RETRY_DELAY_MS = 10;

let rawStdoutWriteTail: Promise<void> = Promise.resolve();

function getRawStdoutWrite(): StdoutTakeoverState["rawStdoutWrite"] {
	if (stdoutTakeoverState) {
		return stdoutTakeoverState.rawStdoutWrite;
	}
	return process.stdout.write.bind(process.stdout) as StdoutTakeoverState["rawStdoutWrite"];
}

async function writeRawStdoutChunk(text: string): Promise<void> {
	while (true) {
		try {
			await new Promise<void>((resolve, reject) => {
				try {
					getRawStdoutWrite()(text, (error) => {
						if (error) reject(error);
						else resolve();
					});
				} catch (error) {
					reject(error instanceof Error ? error : new Error(String(error)));
				}
			});
			return;
		} catch (error) {
			const writeError = error instanceof Error ? error : new Error(String(error));
			const code = (writeError as Error & { code?: unknown }).code;
			if (code !== "ENOBUFS" && code !== "EAGAIN" && code !== "EWOULDBLOCK") {
				throw writeError;
			}
			await new Promise<void>((resolve) => setTimeout(resolve, RAW_STDOUT_RETRY_DELAY_MS));
		}
	}
}

export function takeOverStdout(): void {
	if (stdoutTakeoverState) {
		return;
	}

	const rawStdoutWrite = process.stdout.write.bind(process.stdout) as StdoutTakeoverState["rawStdoutWrite"];
	const rawStderrWrite = process.stderr.write.bind(process.stderr) as StdoutTakeoverState["rawStderrWrite"];
	const originalStdoutWrite = process.stdout.write;

	process.stdout.write = ((
		chunk: string | Uint8Array,
		encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
		callback?: (error?: Error | null) => void,
	): boolean => {
		if (typeof encodingOrCallback === "function") {
			return rawStderrWrite(String(chunk), encodingOrCallback);
		}
		return rawStderrWrite(String(chunk), callback);
	}) as typeof process.stdout.write;

	stdoutTakeoverState = {
		rawStdoutWrite,
		rawStderrWrite,
		originalStdoutWrite,
		originalConsoleMethods: process.versions.bun ? routeBunConsoleThroughStdoutWrite() : new Map(),
	};
}

/**
 * Point Bun's stdout console methods at a `Console` over `process.stdout`, which calls the replaced write as Node's
 * console does, so the output and its formatting match Node. Bun's `console.write` (raw, no newline) goes the same way.
 */
function routeBunConsoleThroughStdoutWrite(): Map<string, unknown> {
	const target = console as unknown as Record<string, unknown>;
	const originals = new Map<string, unknown>();
	// Made at the first call, not at the takeover: node:console and node:util cost a start ~3.5 M instructions to load
	// (`pi -p` takes stdout over), and most runs never print through the console.
	let nodeConsole: Console | undefined;
	const getNodeConsole = (): Console => {
		nodeConsole ??= new (process.getBuiltinModule("node:console").Console)({
			stdout: process.stdout,
			stderr: process.stderr,
		});
		return nodeConsole;
	};
	for (const name of BUN_STDOUT_CONSOLE_METHODS) {
		originals.set(name, target[name]);
		target[name] = (...data: unknown[]): void => (getNodeConsole()[name] as (...data: unknown[]) => void)(...data);
	}
	// Bun's Console prints a trace's stack without its "Trace: <message>" line; Node prints it to stderr with the line.
	const trace = (...data: unknown[]): void => {
		const error = new Error(process.getBuiltinModule("node:util").format(...data));
		error.name = "Trace";
		Error.captureStackTrace(error, trace);
		getNodeConsole().error(error.stack);
	};
	originals.set("trace", target.trace);
	target.trace = trace;
	if (typeof target.write === "function") {
		originals.set("write", target.write);
		target.write = (...data: Array<string | ArrayBufferView>): number => {
			let bytes = 0;
			for (const chunk of data) {
				const buffer =
					typeof chunk === "string"
						? Buffer.from(chunk)
						: Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
				process.stdout.write(buffer.toString());
				bytes += buffer.byteLength;
			}
			return bytes;
		};
	}
	return originals;
}

export function restoreStdout(): void {
	if (!stdoutTakeoverState) {
		return;
	}

	process.stdout.write = stdoutTakeoverState.originalStdoutWrite;
	const target = console as unknown as Record<string, unknown>;
	for (const [name, method] of stdoutTakeoverState.originalConsoleMethods) {
		target[name] = method;
	}
	stdoutTakeoverState = undefined;
}

export function isStdoutTakenOver(): boolean {
	return stdoutTakeoverState !== undefined;
}

export function writeRawStdout(text: string): void {
	if (text.length === 0) {
		return;
	}
	rawStdoutWriteTail = rawStdoutWriteTail.then(() => writeRawStdoutChunk(text));
	void rawStdoutWriteTail.catch(() => {
		process.exit(1);
	});
}

export async function waitForRawStdoutBackpressure(): Promise<void> {
	while (true) {
		const tail = rawStdoutWriteTail;
		await tail;
		if (tail === rawStdoutWriteTail) {
			return;
		}
	}
}

export async function flushRawStdout(): Promise<void> {
	await waitForRawStdoutBackpressure();
	await writeRawStdoutChunk("");
}
