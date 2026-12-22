import {
	type ChildLines,
	type Component,
	dispatchMouseToChildLines,
	renderChildLines,
	type TuiMouseDispatchResult,
	type TuiMouseEvent,
} from "../tui.ts";
import { flattenLines, visibleWidth } from "../utils.ts";

type RenderCache = {
	childLines: readonly string[];
	width: number;
	lines: string[];
};

/**
 * Box component - a container that applies padding and background to all children
 */
export class Box implements Component {
	children: Component[] = [];
	private paddingX: number;
	private paddingY: number;
	private bgFn?: (text: string) => string;

	// Cache for rendered output
	private cache?: RenderCache;
	private childLines?: ChildLines;
	private readonly emptyLines: string[] = [];

	constructor(paddingX = 0, paddingY = 1, bgFn?: (text: string) => string) {
		this.paddingX = paddingX;
		this.paddingY = paddingY;
		this.bgFn = bgFn;
	}

	addChild(component: Component): void {
		this.children.push(component);
		this.invalidateCache();
	}

	removeChild(component: Component): void {
		const index = this.children.indexOf(component);
		if (index !== -1) {
			this.children.splice(index, 1);
			this.invalidateCache();
		}
	}

	clear(): void {
		this.children = [];
		this.invalidateCache();
	}

	/**
	 * Set the background function and paint the lines again, like Text.setCustomBgFn(). A function whose output changes
	 * without being set again, such as one reading the theme, needs invalidate().
	 */
	setBgFn(bgFn?: (text: string) => string): void {
		this.bgFn = bgFn;
		this.cache = undefined;
	}

	setPaddingX(paddingX: number): void {
		if (this.paddingX === paddingX) return;
		this.paddingX = paddingX;
		this.invalidateCache();
	}

	private invalidateCache(): void {
		this.cache = undefined;
		this.childLines = undefined;
	}

	invalidate(): void {
		this.invalidateCache();
		for (const child of this.children) {
			child.invalidate?.();
		}
	}

	handleMouse(event: TuiMouseEvent): TuiMouseDispatchResult | undefined {
		const contentWidth = Math.max(1, event.width - this.paddingX * 2);
		const contentY = event.y - this.paddingY;
		const contentX = event.x - this.paddingX;
		if (contentY < 0 || contentX < 0 || contentX >= contentWidth) return undefined;

		const layout =
			this.childLines?.width === contentWidth
				? this.childLines
				: renderChildLines(this.children, contentWidth, undefined);
		return dispatchMouseToChildLines(layout, { ...event, x: contentX, y: contentY, width: contentWidth });
	}

	render(width: number): readonly string[] {
		if (this.children.length === 0) {
			return this.emptyLines;
		}

		const contentWidth = Math.max(1, width - this.paddingX * 2);

		// Keep the child lines unpadded: unchanged children keep their line array, so the cache check
		// below is one identity comparison. Padding here would create new strings every frame.
		this.childLines = renderChildLines(this.children, contentWidth, this.childLines);
		const childLines = this.childLines.joinLines();

		if (childLines.length === 0) {
			return this.emptyLines;
		}

		// Calling bgFn here to detect a theme change cost a string per box per frame, which added up over the tool rows of
		// a long transcript; theme changes invalidate() instead.
		// What was painted at this width: still good for the child lines that are the same.
		const cache = this.cache?.width === width ? this.cache : undefined;
		if (cache?.childLines === childLines) {
			return cache.lines;
		}

		// Apply background and padding
		const leftPad = " ".repeat(this.paddingX);
		const result: string[] = [];
		let reused = cache !== undefined && cache.childLines.length === childLines.length;

		// Top padding
		for (let i = 0; i < this.paddingY; i++) {
			result.push(cache ? cache.lines[i]! : this.applyBg("", width));
		}

		// Content
		for (let i = 0; i < childLines.length; i++) {
			const line = childLines[i]!;
			if (cache !== undefined && i < cache.childLines.length && cache.childLines[i] === line) {
				result.push(cache.lines[this.paddingY + i]!);
			} else {
				reused = false;
				result.push(this.applyBg(leftPad + line, width));
			}
		}

		// Bottom padding
		for (let i = 0; i < this.paddingY; i++) {
			result.push(cache ? cache.lines[cache.lines.length - this.paddingY + i]! : this.applyBg("", width));
		}

		// Every line is what it was: keep the array, so the parent sees this box unchanged.
		if (reused) {
			cache!.childLines = childLines;
			return cache!.lines;
		}

		// Update cache
		flattenLines(result);
		this.cache = { childLines, width, lines: result };

		return result;
	}

	private applyBg(line: string, width: number): string {
		const visLen = visibleWidth(line);
		const padNeeded = Math.max(0, width - visLen);
		const padded = line + " ".repeat(padNeeded);
		// Already padded to width, so apply the background directly instead of measuring the line again.
		return this.bgFn ? this.bgFn(padded) : padded;
	}
}
