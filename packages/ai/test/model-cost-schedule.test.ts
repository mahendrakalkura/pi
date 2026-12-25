import { afterEach, describe, expect, it, vi } from "vitest";
import { calculateCost } from "../src/models.ts";
import type { Api, Model, ModelCost, Usage } from "../src/types.ts";

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"] as const;

function testModel(cost: ModelCost): Model<Api> {
	return {
		id: "test-model",
		name: "test-model",
		api: "openai-completions",
		provider: "test",
		baseUrl: "https://example.test/v1",
		reasoning: false,
		input: ["text"],
		cost,
		contextWindow: 1_000_000,
		maxTokens: 1000,
	};
}

// One million tokens of each kind, so each cost field equals its rate.
function usage(): Usage {
	return {
		input: 1_000_000,
		output: 1_000_000,
		cacheRead: 1_000_000,
		cacheWrite: 0,
		totalTokens: 3_000_000,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function rates(model: Model<Api>, at: string) {
	const { input, output, cacheRead } = calculateCost(model, usage(), Date.parse(at));
	return [input, output, cacheRead];
}

// DeepSeek: peak on weekdays 01:00-04:00 and 06:00-10:00 UTC, half price otherwise.
const deepseek = testModel({
	input: 0.15,
	output: 0.6,
	cacheRead: 0.003,
	cacheWrite: 0,
	schedule: [
		{
			windows: {
				timeZone: "UTC",
				days: [...WEEKDAYS],
				hours: [
					{ start: 1, end: 4 },
					{ start: 6, end: 10 },
				],
			},
			input: 0.3,
			output: 1.2,
			cacheRead: 0.006,
			cacheWrite: 0,
		},
	],
});
const DEEPSEEK_BASE = [0.15, 0.6, 0.003];
const DEEPSEEK_PEAK = [0.3, 1.2, 0.006];

// Tencent TokenHub DeepSeek: peak on weekdays 09:00-12:00 and 14:00-18:00 Beijing time.
const tencent = testModel({
	input: 0.15,
	output: 0.6,
	cacheRead: 0.003,
	cacheWrite: 0,
	schedule: [
		{
			windows: {
				timeZone: "Asia/Shanghai",
				days: [...WEEKDAYS],
				hours: [
					{ start: 9, end: 12 },
					{ start: 14, end: 18 },
				],
			},
			input: 0.3,
			output: 1.2,
			cacheRead: 0.006,
			cacheWrite: 0,
		},
	],
});

// Tencent Hy4: 50% off until 2026-12-31 23:59:59 Beijing time, list price afterwards.
const hy4 = testModel({
	input: 0.834,
	output: 2.501,
	cacheRead: 0.042,
	cacheWrite: 0,
	schedule: [{ until: "2027-01-01T00:00:00+08:00", input: 0.417, output: 1.2505, cacheRead: 0.021, cacheWrite: 0 }],
});

afterEach(() => {
	vi.useRealTimers();
});

describe("calculateCost schedule", () => {
	it("uses the DeepSeek peak rates inside each UTC window", () => {
		// 2026-12-14 is a Monday.
		for (const at of [
			"2026-12-14T01:00:00Z",
			"2026-12-14T03:59:59Z",
			"2026-12-14T06:00:00Z",
			"2026-12-18T09:59:59Z",
		]) {
			expect(rates(deepseek, at), at).toEqual(DEEPSEEK_PEAK);
		}
	});

	it("uses the DeepSeek base rates outside the windows and at weekends", () => {
		for (const at of [
			"2026-12-14T00:59:59Z",
			"2026-12-14T04:00:00Z",
			"2026-12-14T05:59:59Z",
			"2026-12-14T10:00:00Z",
			"2026-12-19T02:00:00Z",
			"2026-12-20T07:00:00Z",
		]) {
			expect(rates(deepseek, at), at).toEqual(DEEPSEEK_BASE);
		}
	});

	it("reads Beijing windows in Asia/Shanghai", () => {
		// 09:00 and 14:00 Beijing are 01:00 and 06:00 UTC.
		expect(rates(tencent, "2026-12-14T01:00:00Z")).toEqual(DEEPSEEK_PEAK);
		expect(rates(tencent, "2026-12-14T06:30:00Z")).toEqual(DEEPSEEK_PEAK);
		// 12:00, 13:59 and 18:00 Beijing.
		expect(rates(tencent, "2026-12-14T04:00:00Z")).toEqual(DEEPSEEK_BASE);
		expect(rates(tencent, "2026-12-14T05:59:59Z")).toEqual(DEEPSEEK_BASE);
		expect(rates(tencent, "2026-12-14T10:00:00Z")).toEqual(DEEPSEEK_BASE);
		// Saturday 10:00 Beijing.
		expect(rates(tencent, "2026-12-19T02:00:00Z")).toEqual(DEEPSEEK_BASE);
	});

	it("takes the weekday from the window's time zone", () => {
		const kiritimati = testModel({
			...tencent.cost,
			schedule: [
				{
					...tencent.cost.schedule![0]!,
					windows: { ...tencent.cost.schedule![0]!.windows!, timeZone: "Pacific/Kiritimati" },
				},
			],
		});
		// Sunday 20:00 UTC is Monday 10:00 at UTC+14.
		expect(rates(kiritimati, "2026-12-13T20:00:00Z")).toEqual(DEEPSEEK_PEAK);
		// Friday 20:00 UTC is Saturday 10:00 at UTC+14.
		expect(rates(kiritimati, "2026-12-18T20:00:00Z")).toEqual(DEEPSEEK_BASE);
	});

	it("uses the base rates inside the hours on an excluded date", () => {
		const holidays = testModel({
			...deepseek.cost,
			schedule: [
				{
					...deepseek.cost.schedule![0]!,
					windows: { ...deepseek.cost.schedule![0]!.windows!, excludeDates: ["2027-01-01", "2027-10-01"] },
				},
			],
		});
		// 2027-01-01 and 2027-10-01 are Fridays, 2026-12-31 a Thursday and 2027-01-04 a Monday.
		expect(rates(holidays, "2027-01-01T02:00:00Z")).toEqual(DEEPSEEK_BASE);
		expect(rates(holidays, "2027-10-01T07:00:00Z")).toEqual(DEEPSEEK_BASE);
		expect(rates(holidays, "2026-12-31T02:00:00Z")).toEqual(DEEPSEEK_PEAK);
		expect(rates(holidays, "2027-01-04T02:00:00Z")).toEqual(DEEPSEEK_PEAK);
	});

	it("reads excluded dates in the window's time zone", () => {
		const kiritimati = testModel({
			...tencent.cost,
			schedule: [
				{
					...tencent.cost.schedule![0]!,
					windows: {
						...tencent.cost.schedule![0]!.windows!,
						timeZone: "Pacific/Kiritimati",
						excludeDates: ["2026-12-14"],
					},
				},
			],
		});
		// Sunday 2026-12-13 20:00 UTC is Monday 2026-12-14 10:00 at UTC+14, Monday 20:00 UTC is Tuesday 10:00.
		expect(rates(kiritimati, "2026-12-13T20:00:00Z")).toEqual(DEEPSEEK_BASE);
		expect(rates(kiritimati, "2026-12-14T20:00:00Z")).toEqual(DEEPSEEK_PEAK);
	});

	it("keeps the same windows in summer and winter in zones without daylight saving time", () => {
		// 2027-07-05 is a Monday.
		expect(rates(deepseek, "2027-07-05T01:00:00Z")).toEqual(DEEPSEEK_PEAK);
		expect(rates(deepseek, "2027-07-05T00:59:59Z")).toEqual(DEEPSEEK_BASE);
		expect(rates(tencent, "2027-07-05T01:00:00Z")).toEqual(DEEPSEEK_PEAK);
		expect(rates(tencent, "2027-07-05T00:59:59Z")).toEqual(DEEPSEEK_BASE);
	});

	it("applies dated rates until the cutoff and the base rates from it", () => {
		expect(rates(hy4, "2026-12-31T15:59:59.999Z")).toEqual([0.417, 1.2505, 0.021]);
		expect(rates(hy4, "2026-12-31T16:00:00Z")).toEqual([0.834, 2.501, 0.042]);
	});

	it("applies dated rates from their start", () => {
		const flash = testModel({
			input: 0.75,
			output: 3.75,
			cacheRead: 0.075,
			cacheWrite: 0,
			schedule: [{ from: "2027-01-01T00:00:00Z", input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite: 0 }],
		});
		expect(rates(flash, "2026-12-31T23:59:59Z")).toEqual([0.75, 3.75, 0.075]);
		expect(rates(flash, "2027-01-01T00:00:00Z")).toEqual([1.5, 7.5, 0.15]);
	});

	it("uses the first entry that matches", () => {
		const model = testModel({
			...deepseek.cost,
			schedule: [
				{ until: "2026-12-15T00:00:00Z", input: 9, output: 9, cacheRead: 9, cacheWrite: 0 },
				...deepseek.cost.schedule!,
			],
		});
		expect(rates(model, "2026-12-14T02:00:00Z")).toEqual([9, 9, 9]);
		expect(rates(model, "2026-12-15T02:00:00Z")).toEqual(DEEPSEEK_PEAK);
	});

	it("lets a matching tier take precedence over scheduled rates", () => {
		const model = testModel({
			...deepseek.cost,
			tiers: [{ inputTokensAbove: 1_000_000, input: 5, output: 6, cacheRead: 7, cacheWrite: 0 }],
		});
		expect(rates(model, "2026-12-14T02:00:00Z")).toEqual([5, 6, 7]);
	});

	it("prices with the current time when no request time is given", () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-14T02:00:00Z"));
		expect(calculateCost(deepseek, usage()).input).toBe(0.3);
		vi.setSystemTime(new Date("2026-12-14T05:00:00Z"));
		expect(calculateCost(deepseek, usage()).input).toBe(0.15);
	});

	it("leaves models without a schedule unchanged", () => {
		const model = testModel({ input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 });
		for (const at of ["2026-12-14T02:00:00Z", "2026-12-19T02:00:00Z", "2027-07-05T08:00:00Z"]) {
			expect(rates(model, at)).toEqual([1, 2, 0.1]);
		}
		expect(calculateCost(model, usage()).total).toBeCloseTo(3.1, 12);
	});
});
