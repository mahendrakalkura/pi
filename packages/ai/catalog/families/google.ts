// Google Gemini and Gemma models.

import { isGemini3OrLaterById, usesThinkingLevelById } from "../../src/api/google-model-id.ts";
import type { GoogleCompat, Model, ThinkingLevelMap } from "../../src/types.ts";
import type { ChatModel } from "../define.ts";
import { getEffortThinkingLevelMap } from "../reasoning.ts";
import type { ModelsDevReasoningOption } from "../sources/models-dev.ts";

const GOOGLE_SUPPORTED_THINKING_LEVELS = new Set(["minimal", "low", "medium", "high", "xhigh"]);
const GOOGLE_THINKING_KEYS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

function isGemma4Model(modelId: string): boolean {
	return /gemma-?4/.test(modelId.toLowerCase());
}

/**
 * Gemini effort levels from models.dev, normalized to Google's discrete wire levels, with a Gemma 4 fallback. A level map
 * also makes the model send `thinkingLevel` instead of a token budget (`applyGoogleFamilyRules`): never give one to a
 * Gemini 2.5 model.
 */
export function googleThinkingLevels(
	modelId: string,
	reasoningOptions: readonly ModelsDevReasoningOption[] = [],
): ThinkingLevelMap | undefined {
	const effortMap = getEffortThinkingLevelMap(reasoningOptions);
	if (effortMap) {
		const normalized: ThinkingLevelMap = { off: effortMap.off };
		let hasSupported = effortMap.off !== null;
		for (const level of GOOGLE_THINKING_KEYS) {
			const mapped = effortMap[level];
			const supported = mapped && GOOGLE_SUPPORTED_THINKING_LEVELS.has(mapped.toLowerCase()) ? mapped : null;
			normalized[level] = supported;
			if (supported !== null) hasSupported = true;
		}
		if (hasSupported) return normalized;
	}
	if (isGemma4Model(modelId)) {
		return { off: null, minimal: "MINIMAL", low: null, medium: null, high: "HIGH" };
	}
	return undefined;
}

/**
 * The Gemini API flags on every model of the Gemini and Vertex APIs. Two signals, either one enough: thinking levels
 * from models.dev, which catch IDs without a version such as gemini-helium, and the model ID, which catches versioned
 * models models.dev lists without levels. A model that takes levels sends `thinkingLevel` (Gemini 3+ and Gemma 4;
 * Gemini 2.5 has token budgets); a Gemini model with levels is Gemini 3+, which needs tool call IDs and supports
 * strict tools. Flags the provider set win.
 */
export function applyGoogleFamilyRules(model: ChatModel): void {
	if (!onGeminiApi(model)) return;
	const hasLevels = model.thinkingLevelMap !== undefined;
	const gemini3OrLater = isGemini3OrLaterById(model.id) || (hasLevels && model.id.toLowerCase().includes("gemini"));
	const flags: GoogleCompat = {
		thinkingConfig: hasLevels || usesThinkingLevelById(model.id) ? "level" : "budget",
		requiresToolCallId: gemini3OrLater,
		supportsStrictMode: gemini3OrLater,
	};
	model.compat = { ...flags, ...model.compat };
}

// A type guard rather than an inline check: comparing model.api does not narrow the model's compat type.
function onGeminiApi(model: ChatModel): model is Model<"google-generative-ai" | "google-vertex"> {
	return model.api === "google-generative-ai" || model.api === "google-vertex";
}
