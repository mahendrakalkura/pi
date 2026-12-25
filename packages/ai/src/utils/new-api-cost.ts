import type { FetchFunction, Usage } from "../types.ts";
import { sleep } from "./sleep.ts";

/** Response header carrying the id that new-api writes into the request's log entry as `other.request_id`. */
export const NEW_API_REQUEST_ID_HEADER = "x-api-request-id";

/** Wait before each log lookup. The first runs at once; new-api writes the entry a moment after the response. */
const NEW_API_LOG_LOOKUP_DELAYS_MS = [0, 500, 1000, 2000];
/** Bound on the whole lookup, fetches included, so a slow log endpoint cannot hold the turn open. */
const NEW_API_LOOKUP_TIMEOUT_MS = 8000;

export interface NewApiBilledCostLookup {
	/** The provider's API base URL; the log and status endpoints sit at its origin. */
	baseUrl: string;
	apiKey: string;
	/** Value of the `x-api-request-id` response header. */
	requestId: string;
	fetch: FetchFunction;
	signal?: AbortSignal;
}

/** Quota units per USD for each new-api origin, read once from `/api/status`. A failed read is dropped and retried. */
const quotaPerUnitByOrigin = new Map<string, Promise<number>>();

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function getJson(url: string, fetch: FetchFunction, signal: AbortSignal): Promise<unknown> {
	signal.throwIfAborted();
	const response = await fetch(url, { signal });
	if (!response.ok) throw new Error(`new-api ${url.split("?")[0]} returned HTTP ${response.status}`);
	return response.json();
}

async function fetchQuotaPerUnit(origin: string, fetch: FetchFunction, signal: AbortSignal): Promise<number> {
	const body = await getJson(`${origin}/api/status`, fetch, signal);
	const quotaPerUnit = isRecord(body) && isRecord(body.data) ? body.data.quota_per_unit : undefined;
	if (typeof quotaPerUnit !== "number" || !Number.isFinite(quotaPerUnit) || quotaPerUnit <= 0) {
		throw new Error("new-api /api/status has no quota_per_unit");
	}
	return quotaPerUnit;
}

function readQuotaPerUnit(origin: string, fetch: FetchFunction, signal: AbortSignal): Promise<number> {
	let quotaPerUnit = quotaPerUnitByOrigin.get(origin);
	if (!quotaPerUnit) {
		quotaPerUnit = fetchQuotaPerUnit(origin, fetch, signal);
		quotaPerUnitByOrigin.set(origin, quotaPerUnit);
		quotaPerUnit.catch(() => quotaPerUnitByOrigin.delete(origin));
	}
	return quotaPerUnit;
}

function loggedRequestId(item: Record<string, unknown>): unknown {
	if (typeof item.other !== "string") return undefined;
	try {
		const other: unknown = JSON.parse(item.other);
		return isRecord(other) ? other.request_id : undefined;
	} catch {
		return undefined;
	}
}

/** The quota new-api charged for the request, or undefined while its log entry is missing. */
async function findLoggedQuota(origin: string, lookup: NewApiBilledCostLookup, signal: AbortSignal) {
	const url = `${origin}/api/log/token?key=${encodeURIComponent(lookup.apiKey)}`;
	const body = await getJson(url, lookup.fetch, signal);
	const items = isRecord(body) && isRecord(body.data) ? body.data.items : undefined;
	if (!Array.isArray(items)) return undefined;
	for (const item of items) {
		if (!isRecord(item) || loggedRequestId(item) !== lookup.requestId) continue;
		const quota = item.quota;
		return typeof quota === "number" && Number.isFinite(quota) && quota >= 0 ? quota : undefined;
	}
	return undefined;
}

/**
 * Replace the catalog total with the cost a new-api gateway (such as OpenLux) logged for the request. Any failure,
 * abort, or a log entry that does not appear in time keeps the catalog cost.
 */
export async function applyNewApiBilledCost(usage: Usage, lookup: NewApiBilledCostLookup): Promise<void> {
	const timeout = AbortSignal.timeout(NEW_API_LOOKUP_TIMEOUT_MS);
	const signal = lookup.signal ? AbortSignal.any([lookup.signal, timeout]) : timeout;
	try {
		const origin = new URL(lookup.baseUrl).origin;
		const quotaPerUnit = await readQuotaPerUnit(origin, lookup.fetch, signal);
		for (const delay of NEW_API_LOG_LOOKUP_DELAYS_MS) {
			if (delay > 0) await sleep(delay, signal);
			const quota = await findLoggedQuota(origin, lookup, signal);
			if (quota === undefined) continue;
			usage.cost.total = quota / quotaPerUnit;
			usage.cost.totalFromProvider = true;
			return;
		}
	} catch {
		// Best effort: the catalog cost stays.
	}
}
