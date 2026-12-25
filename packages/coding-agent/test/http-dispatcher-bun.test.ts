import http from "node:http";
import net, { type AddressInfo } from "node:net";
import {
	createAssistantMessageEventStream,
	fauxAssistantMessage,
	InMemoryCredentialStore,
	type Model,
} from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { RUNTIME_FETCH_WRAPPER } from "@earendil-works/pi-ai/utils/request-body";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import * as undici from "undici";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type * as Config from "../src/config.ts";
import {
	configureHttpDispatcher,
	createBunIdleTimeoutFetch,
	createBunResendingFetch,
	getProviderFetch,
} from "../src/core/http-dispatcher.ts";
import { createInMemoryModelRegistry, getModelRuntime } from "./model-runtime-test-utils.ts";

vi.mock("../src/config.ts", async (importOriginal) => ({
	...(await importOriginal<typeof Config>()),
	isBunRuntime: true,
}));

// Stands in for Bun's fetch: http-dispatcher.ts takes the global fetch as Bun's own when it loads. A bound function
// named "fetch" prints as native code, so pi-ai's request-body.ts takes it for the runtime's own too. It answers
// requests to upstream.test (the model below) itself, and requests to kept.test with the next step of `kept`: an answer,
// or the reset of a kept connection the server closed before it read the request.
const runtimeFetch = vi.hoisted(() => {
	const nodeFetch = globalThis.fetch;
	const inits: (RequestInit | undefined)[] = [];
	const kept = { steps: [] as ("answer" | "reset")[], sent: 0 };
	const record = async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
		inits.push(init);
		const url = String(input instanceof Request ? input.url : input);
		if (url.startsWith("https://upstream.test/")) {
			return new Response("{}", { status: 400 });
		}
		if (url.startsWith("http://kept.test/")) {
			kept.sent++;
			if (kept.steps.shift() === "reset") {
				throw Object.assign(new Error("The socket connection was closed unexpectedly"), { code: "ECONNRESET" });
			}
			return new Response("ok");
		}
		return nodeFetch(input, init);
	};
	const fetch = Object.defineProperty(record.bind(undefined), "name", { value: "fetch" });
	globalThis.fetch = fetch as typeof globalThis.fetch;
	return { nodeFetch, fetch, inits, kept };
});

afterAll(() => {
	globalThis.fetch = runtimeFetch.nodeFetch;
});

describe("http dispatcher on Bun", () => {
	afterEach(() => {
		configureHttpDispatcher();
		runtimeFetch.inits.length = 0;
	});

	it("leaves the global dispatcher alone and Bun's own timer on with the default timeout", async () => {
		const dispatcher = undici.getGlobalDispatcher();
		configureHttpDispatcher();
		expect(undici.getGlobalDispatcher()).toBe(dispatcher);
		expect(globalThis.fetch).toBe(runtimeFetch.fetch);
		// (Provider requests get the wrapper that sends a request again on a closed kept connection.)
		expect((getProviderFetch() as { [RUNTIME_FETCH_WRAPPER]?: unknown })[RUNTIME_FETCH_WRAPPER]).toBe(
			runtimeFetch.fetch,
		);
		await globalThis.fetch("data:,x");
		expect(runtimeFetch.inits.at(-1)).toBeUndefined();
	});

	it("still rejects an invalid timeout", () => {
		expect(() => configureHttpDispatcher(-1)).toThrow("Invalid HTTP idle timeout: -1");
	});

	// #206: Bun's own 5-minute idle timer ignored httpIdleTimeoutMs, so "disabled" still failed with
	// "The operation timed out." when a slow local model sent nothing for about 6 minutes.
	it("turns off Bun's own idle timer when the timeout is disabled or changed, and restores the default", async () => {
		configureHttpDispatcher(0);
		expect(globalThis.fetch).not.toBe(runtimeFetch.fetch);
		await globalThis.fetch("data:,x");
		expect(runtimeFetch.inits.at(-1)).toMatchObject({ timeout: false });

		configureHttpDispatcher(60_000);
		await globalThis.fetch("data:,x");
		expect(runtimeFetch.inits.at(-1)).toMatchObject({ timeout: false });

		configureHttpDispatcher();
		await globalThis.fetch("data:,x");
		expect(runtimeFetch.inits.at(-1)).toBeUndefined();
	});

	// The wrapper must not cost pi-ai the request body bytes it keeps between requests (#202).
	it("still lets pi-ai send the request body as cached bytes through the wrapper", async () => {
		configureHttpDispatcher(60_000);
		expect(globalThis.fetch).not.toBe(runtimeFetch.fetch);
		const model: Model<"openai-completions"> = {
			id: "test-model",
			name: "Test Model",
			api: "openai-completions",
			provider: "test-provider",
			baseUrl: "https://upstream.test/v1",
			reasoning: false,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 100_000,
			maxTokens: 1_000,
		};
		const context = normalizeContext({ messages: [{ role: "user", content: "hello", timestamp: 0 }] });
		await streamSimple(model, context, { apiKey: "k", maxRetries: 0, sessionId: "s" }).result();
		const body = runtimeFetch.inits.at(-1)?.body;
		expect(body).toBeInstanceOf(Blob);
		expect(JSON.parse(await (body as Blob).text())).toMatchObject({ model: "test-model", stream: true });
	});

	it("keeps a fetch another module installed", () => {
		const replaced = async () => new Response("replaced");
		globalThis.fetch = replaced as typeof globalThis.fetch;
		try {
			configureHttpDispatcher(0);
			expect(globalThis.fetch).toBe(replaced);
			expect(getProviderFetch()).toBeUndefined();
		} finally {
			globalThis.fetch = runtimeFetch.fetch;
		}
	});

	it("sends provider requests through a fetch an extension installed later", () => {
		configureHttpDispatcher();
		expect(getProviderFetch()).toBeDefined();
		const replaced = async () => new Response("replaced");
		globalThis.fetch = replaced as typeof globalThis.fetch;
		try {
			expect(getProviderFetch()).toBeUndefined();
		} finally {
			globalThis.fetch = runtimeFetch.fetch;
		}
		expect(getProviderFetch()).toBeDefined();
	});
});

// review-fixports F7: the resend replaced the global fetch, so an extension's POST to a webhook or a payment API was
// sent twice when a server reset the connection after it processed the request.
describe("Bun fetch that sends a request again on a closed kept connection", () => {
	afterEach(() => {
		configureHttpDispatcher();
		runtimeFetch.kept.steps.length = 0;
		runtimeFetch.kept.sent = 0;
	});

	it("sends Pi's own provider requests again, and an extension's POST not", async () => {
		configureHttpDispatcher();
		const runtime = getModelRuntime(await createInMemoryModelRegistry(new InMemoryCredentialStore()));
		runtime.registerProvider("kept-provider", {
			baseUrl: "http://kept.test/v1",
			apiKey: "test-key",
			api: "openai-completions",
			models: [
				{
					id: "kept-model",
					name: "Kept Model",
					reasoning: false,
					input: ["text"],
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					contextWindow: 100_000,
					maxTokens: 1_000,
				},
			],
			streamSimple: (_model, _context, options) => {
				const stream = createAssistantMessageEventStream();
				void (async () => {
					const send = options?.fetch ?? globalThis.fetch;
					const texts: string[] = [];
					for (let k = 0; k < 2; k++) {
						texts.push(await (await send("http://kept.test/v1/chat", { method: "POST", body: "{}" })).text());
					}
					stream.push({ type: "done", reason: "stop", message: fauxAssistantMessage(texts.join(" ")) });
				})().catch((error: unknown) => {
					const message = fauxAssistantMessage(String(error), { stopReason: "error" });
					stream.push({ type: "error", reason: "error", error: { ...message, errorMessage: String(error) } });
				});
				return stream;
			},
		});
		const model = runtime.getModel("kept-provider", "kept-model");
		if (!model) throw new Error("kept-model is not registered");

		runtimeFetch.kept.steps.push("answer", "reset", "answer");
		const reply = await runtime.streamSimple(model, { messages: [] }).result();
		expect(reply.content).toEqual([{ type: "text", text: "ok ok" }]);
		expect(runtimeFetch.kept.sent).toBe(3);

		runtimeFetch.kept.steps.push("answer", "reset", "answer");
		runtimeFetch.kept.sent = 0;
		expect(await (await globalThis.fetch("http://kept.test/hook", { method: "POST", body: "{}" })).text()).toBe("ok");
		await expect(globalThis.fetch("http://kept.test/hook", { method: "POST", body: "{}" })).rejects.toMatchObject({
			code: "ECONNRESET",
		});
		expect(runtimeFetch.kept.sent).toBe(2);
	});
});

// review-round5 R5: the Bedrock adapter rejects a custom fetch ("Custom fetch is not supported by the Amazon Bedrock
// adapter"), and the provider fetch on Bun is never the global fetch, so a Bedrock request must get no fetch.
describe("Bedrock provider requests on Bun", () => {
	afterEach(() => {
		configureHttpDispatcher();
	});

	async function bedrockRuntime(fetches: (typeof globalThis.fetch | undefined)[]) {
		const runtime = getModelRuntime(await createInMemoryModelRegistry(new InMemoryCredentialStore()));
		runtime.registerProvider("bedrock-provider", {
			baseUrl: "https://bedrock.test",
			apiKey: "test-key",
			api: "bedrock-converse-stream",
			models: [
				{
					id: "bedrock-model",
					name: "Bedrock Model",
					reasoning: false,
					input: ["text"],
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					contextWindow: 100_000,
					maxTokens: 1_000,
				},
			],
			streamSimple: (_model, _context, options) => {
				fetches.push(options?.fetch);
				const stream = createAssistantMessageEventStream();
				stream.push({ type: "done", reason: "stop", message: fauxAssistantMessage("ok") });
				return stream;
			},
		});
		const model = runtime.getModel("bedrock-provider", "bedrock-model");
		if (!model) throw new Error("bedrock-model is not registered");
		return { runtime, model };
	}

	it("sends a Bedrock request with no fetch while other providers get the resending one", async () => {
		configureHttpDispatcher();
		expect(getProviderFetch()).toBeDefined();
		const fetches: (typeof globalThis.fetch | undefined)[] = [];
		const { runtime, model } = await bedrockRuntime(fetches);
		await runtime.streamSimple(model, { messages: [] }).result();
		expect(fetches).toEqual([undefined]);
	});

	it("still passes a fetch the caller gave", async () => {
		configureHttpDispatcher();
		const fetches: (typeof globalThis.fetch | undefined)[] = [];
		const { runtime, model } = await bedrockRuntime(fetches);
		const callerFetch = (async () => new Response("caller")) as unknown as typeof globalThis.fetch;
		await runtime.streamSimple(model, { messages: [] }, { fetch: callerFetch }).result();
		expect(fetches).toEqual([callerFetch]);
	});
});

// #206: the idle timeout Bun's fetch gets instead of its own timer.
describe("Bun idle timeout fetch", () => {
	const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	let server: http.Server;
	let baseUrl: string;

	beforeAll(async () => {
		server = http.createServer(async (request, response) => {
			const [, headerDelay = "0", gap = "0"] = request.url?.split("/") ?? [];
			await sleep(Number(headerDelay));
			response.writeHead(200, { "content-type": "text/event-stream" });
			response.write("data: 1\n\n");
			await sleep(Number(gap));
			response.end("data: 2\n\n");
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterAll(async () => {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it("waits for slow headers and a slow stream when disabled", async () => {
		const fetch = createBunIdleTimeoutFetch(runtimeFetch.nodeFetch, 0);
		const response = await fetch(`${baseUrl}/300/300`);
		expect(await response.text()).toBe("data: 1\n\ndata: 2\n\n");
	});

	it("waits for slow headers and a slow stream when the timeout is longer than a timer holds", async () => {
		// 35 days: setTimeout() would fire such a timer after 1 ms.
		const fetch = createBunIdleTimeoutFetch(runtimeFetch.nodeFetch, 3_000_000_000);
		const response = await fetch(`${baseUrl}/50/50`);
		expect(await response.text()).toBe("data: 1\n\ndata: 2\n\n");
	});

	it("waits for headers and a stream that are slower than Bun's timer but within the timeout", async () => {
		const fetch = createBunIdleTimeoutFetch(runtimeFetch.nodeFetch, 1_000);
		const response = await fetch(`${baseUrl}/300/300`);
		expect(response.status).toBe(200);
		expect(response.url).toBe(`${baseUrl}/300/300`);
		expect(await response.text()).toBe("data: 1\n\ndata: 2\n\n");
	});

	it("fails when the headers take longer than the timeout", async () => {
		const fetch = createBunIdleTimeoutFetch(runtimeFetch.nodeFetch, 100);
		await expect(fetch(`${baseUrl}/1000/0`)).rejects.toMatchObject({
			name: "TimeoutError",
			message: "No data from the server for 0.1 s (HTTP idle timeout)",
		});
	});

	it("fails when the stream stalls longer than the timeout", async () => {
		const fetch = createBunIdleTimeoutFetch(runtimeFetch.nodeFetch, 100);
		const response = await fetch(`${baseUrl}/0/1000`);
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: 1\n\n");
		await expect(reader.read()).rejects.toMatchObject({ name: "TimeoutError" });
	});

	it("does not count the time the reader spends between reads", async () => {
		const fetch = createBunIdleTimeoutFetch(runtimeFetch.nodeFetch, 200);
		const response = await fetch(`${baseUrl}/0/0`);
		await sleep(400);
		expect(await response.text()).toBe("data: 1\n\ndata: 2\n\n");
	});

	it("still ends the request when the caller aborts", async () => {
		const fetch = createBunIdleTimeoutFetch(runtimeFetch.nodeFetch, 0);
		const controller = new AbortController();
		const request = fetch(`${baseUrl}/1000/0`, { signal: controller.signal });
		controller.abort();
		await expect(request).rejects.toMatchObject({ name: "AbortError" });
	});
});

/**
 * Bun's fetch on a kept-alive connection: a request sent on it as the server closes it fails with ECONNRESET, and Bun does
 * not send it again. This stands in for Bun's fetch: node:http with kept connections, which fails so too (Node's own
 * fetch, undici, sends the request again itself).
 */
function keptConnectionFetch(agent: http.Agent): typeof globalThis.fetch {
	return (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) =>
		new Promise<Response>((resolve, reject) => {
			const request = http.request(String(input), { method: init?.method ?? "GET", agent }, (response) => {
				const body = new ReadableStream<Uint8Array>({
					start(controller) {
						response.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
						response.on("end", () => controller.close());
						response.on("error", (error) => controller.error(error));
						response.on("aborted", () =>
							controller.error(Object.assign(new Error("aborted"), { code: "ECONNRESET" })),
						);
					},
				});
				resolve(new Response(body, { status: response.statusCode }));
			});
			request.on("error", reject);
			request.end(typeof init?.body === "string" ? init.body : undefined);
		})) as typeof globalThis.fetch;
}

describe("Bun fetch on a kept connection the server closed", () => {
	let server: net.Server;
	let baseUrl: string;
	let connections = 0;
	const agents: http.Agent[] = [];
	const agent = () => {
		const made = new http.Agent({ keepAlive: true, maxSockets: 1 });
		agents.push(made);
		return made;
	};

	// Answers the first request of a connection; the next one on it is reset unanswered (/reset), or gets its headers and
	// half its body before the reset (/half), or is answered after the server closes (/close: answer, then close).
	beforeAll(async () => {
		server = net.createServer((socket) => {
			connections++;
			let requests = 0;
			let buffered = "";
			socket.on("error", () => {});
			socket.on("data", (data) => {
				buffered += data.toString("latin1");
				for (let end = buffered.indexOf("\r\n\r\n"); end !== -1; end = buffered.indexOf("\r\n\r\n")) {
					const head = buffered.slice(0, end);
					buffered = buffered.slice(end + 4);
					const mode = head.split(" ")[1]?.split("/")[1];
					if (++requests === 1 || mode === "fresh") {
						if (mode === "fresh") socket.resetAndDestroy();
						else socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok");
						if (mode === "close") socket.end();
					} else if (mode === "half") {
						socket.write("HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nhalf", () => socket.resetAndDestroy());
					} else {
						socket.resetAndDestroy();
					}
				}
			});
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterAll(async () => {
		for (const made of agents) made.destroy();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it("sends a request again once when a kept connection is reset before an answer", async () => {
		const bunFetch = keptConnectionFetch(agent());
		expect(await (await bunFetch(`${baseUrl}/reset`)).text()).toBe("ok");
		await expect(bunFetch(`${baseUrl}/reset`)).rejects.toMatchObject({ code: "ECONNRESET" });

		const resending = createBunResendingFetch(keptConnectionFetch(agent()));
		const before = connections;
		expect(await (await resending(`${baseUrl}/reset`, { method: "POST", body: "{}" })).text()).toBe("ok");
		expect(await (await resending(`${baseUrl}/reset`, { method: "POST", body: "{}" })).text()).toBe("ok");
		expect(connections - before).toBe(2);
	});

	it("does not send it again after the answer started, nor when the first connection fails", async () => {
		const sent: string[] = [];
		const bunFetch = keptConnectionFetch(agent());
		const resending = createBunResendingFetch((async (
			input: Parameters<typeof globalThis.fetch>[0],
			init?: RequestInit,
		) => {
			sent.push(String(input));
			return bunFetch(input, init);
		}) as typeof globalThis.fetch);
		expect(await (await resending(`${baseUrl}/half`)).text()).toBe("ok");
		const half = await resending(`${baseUrl}/half`);
		await expect(half.text()).rejects.toThrow();
		expect(sent).toHaveLength(2);

		const fresh = createBunResendingFetch(keptConnectionFetch(agent()));
		await expect(fresh(`${baseUrl}/fresh`)).rejects.toMatchObject({ code: "ECONNRESET" });
	});

	it("does not send an aborted request or a stream body again, nor other failures", async () => {
		let calls = 0;
		const reset = Object.assign(new Error("The socket connection was closed unexpectedly"), { code: "ECONNRESET" });
		const failing = createBunResendingFetch((async (input: Parameters<typeof globalThis.fetch>[0]) => {
			calls++;
			if (String(input).endsWith("/first")) return new Response("ok");
			if (String(input).endsWith("/refused")) throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
			throw reset;
		}) as typeof globalThis.fetch);
		await failing("http://kept.test/first");
		calls = 0;
		const aborted = new AbortController();
		aborted.abort();
		await expect(failing("http://kept.test/a", { signal: aborted.signal })).rejects.toBe(reset);
		await expect(failing("http://kept.test/a", { method: "POST", body: new ReadableStream() })).rejects.toBe(reset);
		await expect(failing("http://kept.test/refused")).rejects.toMatchObject({ code: "ECONNREFUSED" });
		expect(calls).toBe(3);
		// (Sent again once only.)
		await expect(failing("http://kept.test/a", { method: "POST", body: "{}" })).rejects.toBe(reset);
		expect(calls).toBe(5);
	});

	it("loses no request to a server that closes every connection after its answer", async () => {
		// (The race of a server closing idle connections: the next request may go out on the connection as it closes.)
		const resending = createBunResendingFetch(keptConnectionFetch(agent()));
		for (let k = 0; k < 50; k++) expect(await (await resending(`${baseUrl}/close`)).text()).toBe("ok");
	});
});
