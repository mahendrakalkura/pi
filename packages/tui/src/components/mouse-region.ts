import {
	type Component,
	dispatchMouseEvent,
	markReportsChanges,
	renderChildFor,
	reportRenderChange,
	reportsChanges,
	setSubtreeReportsChanges,
	type TuiMouseDispatchResult,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "../tui.ts";

export type MouseRegionHandler = (event: TuiMouseEvent) => TuiMouseEventResult | undefined;

/** Adds mouse handling to an existing component without changing its rendering. */
export class MouseRegion implements Component {
	private readonly child: Component;
	private readonly onMouse: MouseRegionHandler;

	constructor(child: Component, onMouse: MouseRegionHandler) {
		this.child = child;
		this.onMouse = onMouse;
	}

	render(width: number): readonly string[] {
		const lines = renderChildFor(this, this.child, width);
		setSubtreeReportsChanges(this, reportsChanges(this.child));
		return lines;
	}

	handleMouse(event: TuiMouseEvent): TuiMouseDispatchResult | TuiMouseEventResult | undefined {
		const childResult = dispatchMouseEvent(this.child, event);
		return childResult ?? this.onMouse(event);
	}

	invalidate(): void {
		this.child.invalidate();
		reportRenderChange(this);
	}
}

markReportsChanges(MouseRegion);
