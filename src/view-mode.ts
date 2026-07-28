import type { MarkdownView, MarkdownViewModeType } from "obsidian";

/**
 * Switch a Markdown view between reading ("preview") and editing ("source"),
 * preserving the rest of the view state and keeping the switch out of
 * navigation history. Returns null when the view is already in that mode.
 */
export function setViewMode(
	view: MarkdownView,
	mode: MarkdownViewModeType
): Promise<void> | null {
	if (view.getMode() === mode) return null;
	return view.setState(
		{ ...view.getState(), mode },
		{ history: false }
	);
}
