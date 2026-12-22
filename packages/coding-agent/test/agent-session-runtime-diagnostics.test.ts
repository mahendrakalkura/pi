import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerFauxProvider } from "@earendil-works/pi-ai/compat";
import { Container } from "@earendil-works/pi-tui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
	type AgentSessionRuntimeDiagnostic,
	type CreateAgentSessionRuntimeFactory,
	createAgentSessionFromServices,
	createAgentSessionRuntime,
	createAgentSessionServices,
} from "../src/core/agent-session-runtime.ts";
import { AuthStorage } from "../src/core/auth-storage.ts";
import { ModelRuntime } from "../src/core/model-runtime.ts";
import { SessionManager } from "../src/core/session-manager.ts";
import { InteractiveMode } from "../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../src/modes/interactive/theme/theme.ts";
import { assistantMsg, userMsg } from "./utilities.ts";

describe("AgentSessionRuntime.takeUnreportedDiagnostics", () => {
	const cleanups: Array<() => Promise<void> | void> = [];

	beforeAll(() => initTheme("dark"));

	afterEach(async () => {
		vi.restoreAllMocks();
		while (cleanups.length > 0) {
			await cleanups.pop()?.();
		}
	});

	/** A runtime whose factory returns whatever `nextDiagnostics` holds when it runs. */
	async function createRuntimeForTest(
		nextDiagnostics: { current: AgentSessionRuntimeDiagnostic[] },
		openSession: (tempDir: string) => SessionManager = (tempDir) => SessionManager.inMemory(tempDir),
	) {
		const tempDir = join(tmpdir(), `pi-runtime-diagnostics-${Date.now()}-${Math.random().toString(36).slice(2)}`);
		mkdirSync(tempDir, { recursive: true });
		const faux = registerFauxProvider({ models: [{ id: "faux-1", reasoning: false }] });
		const authStorage = AuthStorage.inMemory();
		await authStorage.modify(faux.getModel().provider, async () => ({ type: "api_key", key: "faux-key" }));
		const modelRuntime = await ModelRuntime.create({
			credentials: authStorage,
			modelsPath: join(tempDir, "models.json"),
		});

		const createRuntime: CreateAgentSessionRuntimeFactory = async ({ cwd, sessionManager, sessionStartEvent }) => {
			const services = await createAgentSessionServices({
				cwd,
				agentDir: tempDir,
				modelRuntime,
				resourceLoaderOptions: { noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true },
			});
			return {
				...(await createAgentSessionFromServices({
					services,
					sessionManager,
					sessionStartEvent,
					model: faux.getModel(),
				})),
				services,
				diagnostics: nextDiagnostics.current,
			};
		};

		const runtime = await createAgentSessionRuntime(createRuntime, {
			cwd: tempDir,
			agentDir: tempDir,
			sessionManager: openSession(tempDir),
		});
		cleanups.push(async () => {
			await runtime.dispose();
			faux.unregister();
			if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
		});
		return { runtime, tempDir };
	}

	// The runtime factory runs again on every session replacement, but modes only reported the startup
	// diagnostics, so a problem that first appeared on /new or /resume was never shown. Found while fixing #11264.
	it("returns each diagnostic once, at startup and after replacements", async () => {
		const settingsWarning: AgentSessionRuntimeDiagnostic = { type: "warning", message: "settings warning" };
		const extensionError: AgentSessionRuntimeDiagnostic = { type: "error", message: "extension failed" };
		const nextDiagnostics = { current: [settingsWarning] };
		const { runtime } = await createRuntimeForTest(nextDiagnostics);

		expect(runtime.takeUnreportedDiagnostics()).toEqual([settingsWarning]);
		expect(runtime.takeUnreportedDiagnostics()).toEqual([]);

		nextDiagnostics.current = [settingsWarning, extensionError];
		await runtime.newSession();
		expect(runtime.takeUnreportedDiagnostics()).toEqual([extensionError]);
		expect(runtime.takeUnreportedDiagnostics()).toEqual([]);

		await runtime.newSession();
		expect(runtime.takeUnreportedDiagnostics()).toEqual([]);
	});

	// Reload re-reads settings.json but no runtime is created, so an invalid settings file found by /reload or
	// ctx.reload() was never reported.
	it("returns settings errors found by reload once", async () => {
		const { runtime, tempDir } = await createRuntimeForTest({ current: [] });
		expect(runtime.takeUnreportedDiagnostics()).toEqual([]);

		writeFileSync(join(tempDir, "settings.json"), "{ invalid");
		await runtime.reload();
		const diagnostics = runtime.takeUnreportedDiagnostics();
		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0]).toMatchObject({ type: "warning" });
		expect(diagnostics[0]?.message).toContain(`Invalid settings file ${join(tempDir, "settings.json")}`);

		await runtime.reload();
		expect(runtime.takeUnreportedDiagnostics()).toEqual([]);
	});

	/** A session file in `dir` whose fourth line a partial write cut short. */
	function writeDamagedSession(dir: string): string {
		const session = SessionManager.create(dir, dir);
		session.appendMessage(userMsg("original prompt"));
		for (let i = 0; i < 2; i++) {
			session.appendMessage(assistantMsg(`answer ${i}`));
			session.appendMessage(userMsg(`question ${i}`));
		}
		const file = session.getSessionFile()!;
		const lines = readFileSync(file, "utf8").trimEnd().split("\n");
		lines[3] = lines[3].slice(0, 30);
		writeFileSync(file, `${lines.join("\n")}\n`);
		return file;
	}

	const damagedWarning = (file: string): AgentSessionRuntimeDiagnostic => ({
		type: "warning",
		message: `Session file ${file} has damaged lines; relinked 1 entry whose parent was lost.`,
	});

	// review-fixports F5: SessionManager printed this warning with console.warn, which wrote over the interactive TUI
	// on /resume and /fork. It is a runtime diagnostic now, which print, JSON and RPC mode write to stderr.
	it("reports damaged lines of the startup session file as a diagnostic", async () => {
		const warn = vi.spyOn(console, "warn");
		let file = "";
		const { runtime } = await createRuntimeForTest({ current: [] }, (tempDir) => {
			file = writeDamagedSession(tempDir);
			return SessionManager.open(file, tempDir);
		});

		expect(runtime.takeUnreportedDiagnostics()).toEqual([damagedWarning(file)]);
		expect(warn).not.toHaveBeenCalled();
	});

	it("shows damaged lines of a resumed session file in the interactive transcript, not on the console", async () => {
		const { runtime, tempDir } = await createRuntimeForTest({ current: [] });
		expect(runtime.takeUnreportedDiagnostics()).toEqual([]);
		const file = writeDamagedSession(tempDir);
		// The host InteractiveMode sets: it shows the diagnostics of the new runtime after a replacement.
		const prototype = InteractiveMode.prototype as unknown as {
			showError(message: string): void;
			showRuntimeDiagnostics(diagnostics: readonly AgentSessionRuntimeDiagnostic[]): void;
			showStatus(message: string): void;
			showWarning(message: string): void;
		};
		const chatContainer = new Container();
		const host = {
			chatContainer,
			outputPad: 1,
			ui: { requestRender: vi.fn() },
			showError: vi.fn(),
			showStatus: vi.fn(),
			showWarning: prototype.showWarning,
		};
		runtime.setRebindSession(async () => {
			prototype.showRuntimeDiagnostics.call(host, runtime.takeUnreportedDiagnostics());
		});
		const warn = vi.spyOn(console, "warn");
		const error = vi.spyOn(console, "error");

		await runtime.switchSession(file);

		const transcript = chatContainer.children.flatMap((child) => child.render(400)).join("\n");
		expect(transcript).toContain(`Warning: ${damagedWarning(file).message}`);
		expect(host.showError).not.toHaveBeenCalled();
		expect(warn).not.toHaveBeenCalled();
		expect(error).not.toHaveBeenCalled();
	});
});
