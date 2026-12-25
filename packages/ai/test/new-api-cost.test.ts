import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchFunction, Usage } from "../src/types.ts";
import { applyNewApiBilledCost } from "../src/utils/new-api-cost.ts";

const QUOTA_PER_UNIT = 500000;
const REQUEST_ID = "202612141346059912150915HQmmL8Y";

function usage(): Usage {
	return {
		input: 2544,
		output: 16,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 2560,
		cost: {
			input: 0.0003816,
			output: 0.0000096,
			cacheRead: 0,
			cacheWrite: 0,
			total: 0.0003912,
			totalFromProvider: false,
		},
	};
}

function logItem(requestId: string, quota: number) {
	return {
		quota,
		model_name: "deepseek-v4.1-flash",
		other: JSON.stringify({ request_id: requestId, group_ratio: 0.5 }),
	};
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fetch that answers /api/status and returns each listed log page in turn, repeating the last one. */
function gateway(
	logPages: unknown[][],
	status: () => Response = () => json({ data: { quota_per_unit: QUOTA_PER_UNIT } }),
) {
	let page = 0;
	const fetch = vi.fn(async (input: string | URL | Request) => {
		const url = String(input);
		if (url.endsWith("/api/status")) return status();
		const items = logPages[Math.min(page, logPages.length - 1)];
		page++;
		return json({ success: true, data: { items } });
	});
	return { fetch: fetch as unknown as FetchFunction, calls: fetch.mock.calls };
}

function urls(calls: unknown[][]): string[] {
	return calls.map((call) => String(call[0]));
}

afterEach(() => {
	vi.useRealTimers();
});

describe("applyNewApiBilledCost", () => {
	it("replaces the catalog total with the logged quota of the matching request", async () => {
		const { fetch, calls } = gateway([[logItem("other-request", 999), logItem(REQUEST_ID, 196)]]);
		const value = usage();
		await applyNewApiBilledCost(value, {
			baseUrl: "https://match.test/v1",
			apiKey: "sk-test/+",
			requestId: REQUEST_ID,
			fetch,
		});
		expect(value.cost.total).toBe(196 / QUOTA_PER_UNIT);
		expect(value.cost.totalFromProvider).toBe(true);
		expect(value.cost.input).toBe(0.0003816);
		expect(urls(calls)).toEqual([
			"https://match.test/api/status",
			"https://match.test/api/log/token?key=sk-test%2F%2B",
		]);
	});

	it("retries while the log entry lags behind the response", async () => {
		vi.useFakeTimers();
		const { fetch, calls } = gateway([[], [logItem("other-request", 1)], [logItem(REQUEST_ID, 75)]]);
		const value = usage();
		const applied = applyNewApiBilledCost(value, {
			baseUrl: "https://lag.test/v1",
			apiKey: "k",
			requestId: REQUEST_ID,
			fetch,
		});
		await vi.runAllTimersAsync();
		await applied;
		expect(value.cost.total).toBe(75 / QUOTA_PER_UNIT);
		expect(value.cost.totalFromProvider).toBe(true);
		expect(urls(calls).filter((url) => url.includes("/api/log/token"))).toHaveLength(3);
	});

	it("keeps the catalog cost when no log entry matches", async () => {
		vi.useFakeTimers();
		const { fetch, calls } = gateway([[logItem("other-request", 63), { quota: 5, other: "not json" }]]);
		const value = usage();
		const applied = applyNewApiBilledCost(value, {
			baseUrl: "https://miss.test/v1",
			apiKey: "k",
			requestId: REQUEST_ID,
			fetch,
		});
		await vi.runAllTimersAsync();
		await applied;
		expect(value.cost).toEqual(usage().cost);
		expect(urls(calls).filter((url) => url.includes("/api/log/token"))).toHaveLength(4);
	});

	it("stops waiting when the request signal aborts", async () => {
		vi.useFakeTimers();
		const { fetch, calls } = gateway([[]]);
		const controller = new AbortController();
		const value = usage();
		const applied = applyNewApiBilledCost(value, {
			baseUrl: "https://abort.test/v1",
			apiKey: "k",
			requestId: REQUEST_ID,
			fetch,
			signal: controller.signal,
		});
		await vi.advanceTimersByTimeAsync(0);
		controller.abort();
		await applied;
		expect(value.cost).toEqual(usage().cost);
		expect(urls(calls).filter((url) => url.includes("/api/log/token"))).toHaveLength(1);
	});

	it("does not fetch when the signal is already aborted", async () => {
		const { fetch, calls } = gateway([[logItem(REQUEST_ID, 196)]]);
		const value = usage();
		await applyNewApiBilledCost(value, {
			baseUrl: "https://aborted.test/v1",
			apiKey: "k",
			requestId: REQUEST_ID,
			fetch,
			signal: AbortSignal.abort(),
		});
		expect(value.cost).toEqual(usage().cost);
		expect(calls).toHaveLength(0);
	});

	it("reads quota_per_unit once per origin", async () => {
		const { fetch, calls } = gateway([[logItem(REQUEST_ID, 196)]]);
		for (let i = 0; i < 3; i++) {
			const value = usage();
			await applyNewApiBilledCost(value, {
				baseUrl: "https://cached.test/v1",
				apiKey: "k",
				requestId: REQUEST_ID,
				fetch,
			});
			expect(value.cost.total).toBe(196 / QUOTA_PER_UNIT);
		}
		expect(urls(calls).filter((url) => url.endsWith("/api/status"))).toHaveLength(1);
		expect(urls(calls).filter((url) => url.includes("/api/log/token"))).toHaveLength(3);
	});

	it("reads quota_per_unit again after a failed status read", async () => {
		let statusCalls = 0;
		const { fetch } = gateway([[logItem(REQUEST_ID, 196)]], () => {
			statusCalls++;
			return statusCalls === 1 ? json({ success: false }, 500) : json({ data: { quota_per_unit: QUOTA_PER_UNIT } });
		});
		const failed = usage();
		await applyNewApiBilledCost(failed, {
			baseUrl: "https://flaky.test/v1",
			apiKey: "k",
			requestId: REQUEST_ID,
			fetch,
		});
		expect(failed.cost).toEqual(usage().cost);

		const billed = usage();
		await applyNewApiBilledCost(billed, {
			baseUrl: "https://flaky.test/v1",
			apiKey: "k",
			requestId: REQUEST_ID,
			fetch,
		});
		expect(billed.cost.total).toBe(196 / QUOTA_PER_UNIT);
		expect(statusCalls).toBe(2);
	});
});
