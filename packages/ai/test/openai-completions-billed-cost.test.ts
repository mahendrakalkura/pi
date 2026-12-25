import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stream as streamOpenAICompletions } from "../src/api/openai-completions.ts";
import { getModel, normalizeContext } from "../src/compat.ts";
import type { FetchFunction, Model, OpenAICompletionsCompat } from "../src/types.ts";

const REQUEST_ID = "202612141346059912150915HQmmL8Y";

const mockState = vi.hoisted(() => ({
	// Runs while the stream is read, after the request started.
	beforeUsage: (() => {}) as () => void,
}));

vi.mock("openai", () => {
	class FakeOpenAI {
		chat = {
			completions: {
				create: () => {
					const stream = {
						async *[Symbol.asyncIterator]() {
							mockState.beforeUsage();
							yield {
								choices: [{ delta: { content: "hi" }, finish_reason: "stop" }],
								usage: {
									prompt_tokens: 1_000_000,
									completion_tokens: 1_000_000,
									prompt_tokens_details: { cached_tokens: 0 },
								},
							};
						},
					};
					const promise = Promise.resolve(stream) as Promise<typeof stream> & {
						withResponse: () => Promise<{ data: typeof stream; response: { status: number; headers: Headers } }>;
					};
					promise.withResponse = async () => ({
						data: stream,
						response: { status: 200, headers: new Headers({ "x-api-request-id": REQUEST_ID }) },
					});
					return promise;
				},
			},
		};
	}

	return { default: FakeOpenAI };
});

function createModel(compat: OpenAICompletionsCompat | undefined, cost?: Model<"openai-completions">["cost"]) {
	const { compat: _compat, ...baseModel } = getModel("openai", "gpt-4o-mini");
	return {
		...(baseModel as Omit<Model<"openai-completions">, "api">),
		api: "openai-completions",
		baseUrl: "https://gateway.test/v1",
		...(cost ? { cost } : {}),
		...(compat ? { compat } : {}),
	} satisfies Model<"openai-completions">;
}

function gatewayFetch() {
	const fetch = vi.fn(async (input: string | URL | Request) => {
		const url = String(input);
		const body = url.endsWith("/api/status")
			? { data: { quota_per_unit: 500000 } }
			: { data: { items: [{ quota: 196, other: JSON.stringify({ request_id: REQUEST_ID }) }] } };
		return new Response(JSON.stringify(body), { status: 200 });
	});
	return { fetch: fetch as unknown as FetchFunction, calls: fetch.mock.calls };
}

async function run(model: Model<"openai-completions">, fetch?: FetchFunction) {
	return streamOpenAICompletions(
		model,
		normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] }),
		{ apiKey: "sk-test", ...(fetch ? { fetch } : {}) },
	).result();
}

beforeEach(() => {
	mockState.beforeUsage = () => {};
});

afterEach(() => {
	vi.useRealTimers();
});

describe("openai-completions billed cost", () => {
	it("uses the new-api logged cost when compat.billedCost is new-api", async () => {
		const { fetch, calls } = gatewayFetch();
		const message = await run(createModel({ billedCost: "new-api" }), fetch);
		expect(message.stopReason).toBe("stop");
		expect(message.usage.cost.total).toBe(196 / 500000);
		expect(message.usage.cost.totalFromProvider).toBe(true);
		expect(calls.map((call) => String(call[0]))).toEqual([
			"https://gateway.test/api/status",
			"https://gateway.test/api/log/token?key=sk-test",
		]);
	});

	it("does not look up the log without the compat flag", async () => {
		const { fetch, calls } = gatewayFetch();
		const message = await run(createModel(undefined), fetch);
		expect(message.usage.cost.totalFromProvider).toBe(false);
		expect(calls).toHaveLength(0);
	});

	it("prices usage with the rates in effect when the request started", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		// Monday 03:59:59 UTC, inside the peak window; the usage arrives after it closes.
		vi.setSystemTime(new Date("2026-12-14T03:59:59Z"));
		mockState.beforeUsage = () => vi.setSystemTime(new Date("2026-12-14T04:00:30Z"));
		const peak = { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0 };
		const model = createModel(undefined, {
			input: 0.15,
			output: 0.6,
			cacheRead: 0.003,
			cacheWrite: 0,
			schedule: [{ windows: { timeZone: "UTC", days: ["mon"], hours: [{ start: 1, end: 4 }] }, ...peak }],
		});
		const message = await run(model);
		expect(message.usage.cost.input).toBeCloseTo(0.3, 12);
		expect(message.usage.cost.output).toBeCloseTo(1.2, 12);
	});
});
