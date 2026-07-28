import type { Editor, EditorPosition } from "obsidian";
import type { CursorPosition } from "./settings";

// How much surrounding text we capture around the click point.
// Bigger snippets are more likely to match uniquely; smaller snippets are
// more tolerant of markdown rendering that drops/changes characters.
const SNIPPET_BEFORE_CHARS = 80;
const SNIPPET_AFTER_CHARS = 40;
const MIN_SNIPPET_CHARS = 6;

export interface CaretPoint {
	node: Node;
	offset: number;
}

export interface ClickAnchor {
	snippet: string;
	offsetInSnippet: number;
}

export function caretFromPoint(
	evt: MouseEvent,
	doc: Document
): CaretPoint | null {
	const docWithCaretPosition = doc as Document & {
		caretPositionFromPoint?: (
			x: number,
			y: number
		) => { offsetNode: Node; offset: number } | null;
	};
	if (typeof docWithCaretPosition.caretPositionFromPoint === "function") {
		const pos = docWithCaretPosition.caretPositionFromPoint(
			evt.clientX,
			evt.clientY
		);
		if (pos) return { node: pos.offsetNode, offset: pos.offset };
	}

	// Fallback for older Chromium versions where the standardized
	// `caretPositionFromPoint` is unavailable.
	const docWithCaretRange = doc as Document & {
		caretRangeFromPoint?: (x: number, y: number) => Range | null;
	};
	// eslint-disable-next-line @typescript-eslint/no-deprecated
	if (typeof docWithCaretRange.caretRangeFromPoint === "function") {
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		const range = docWithCaretRange.caretRangeFromPoint(
			evt.clientX,
			evt.clientY
		);
		if (range) {
			return { node: range.startContainer, offset: range.startOffset };
		}
	}

	return null;
}

export function captureClickAnchor(
	caret: CaretPoint | null,
	previewContainer: Element
): ClickAnchor | null {
	if (!caret) return null;

	// Scope the text walk to the rendered note, so we don't pick up text
	// from neighboring panes/UI.
	const scope =
		previewContainer.querySelector(".markdown-preview-section") ??
		previewContainer;

	if (!scope.contains(caret.node)) return null;

	// Range boundaries natively treat an element-node offset as a child
	// index, which matches what caretPositionFromPoint returns.
	const range = scope.ownerDocument.createRange();
	range.selectNodeContents(scope);
	range.setEnd(caret.node, caret.offset);
	const before = range.toString().slice(-SNIPPET_BEFORE_CHARS);

	range.selectNodeContents(scope);
	range.setStart(caret.node, caret.offset);
	const after = range.toString().slice(0, SNIPPET_AFTER_CHARS);

	const snippet = before + after;
	if (snippet.trim().length < MIN_SNIPPET_CHARS) return null;

	return { snippet, offsetInSnippet: before.length };
}

export function placeCursor(
	editor: Editor | undefined,
	position: CursorPosition,
	anchor: ClickAnchor | null
): void {
	if (!editor) return;
	editor.setCursor(resolveCursor(editor, position, anchor));
	editor.focus();
}

function resolveCursor(
	editor: Editor,
	position: CursorPosition,
	anchor: ClickAnchor | null
): EditorPosition {
	if (position === "top") return { line: 0, ch: 0 };

	if (position === "click" && anchor) {
		const offset = locateAnchorInSource(editor.getValue(), anchor);
		if (offset !== null) return editor.offsetToPos(offset);
		// Fall through to bottom if we can't find the click point.
	}

	const lastLine = editor.lastLine();
	return { line: lastLine, ch: editor.getLine(lastLine).length };
}

function locateAnchorInSource(
	source: string,
	anchor: ClickAnchor
): number | null {
	const { snippet, offsetInSnippet } = anchor;

	const direct = source.indexOf(snippet);
	if (direct !== -1) return direct + offsetInSnippet;

	// The text just before the click is the most reliable anchor because it
	// is what the user's eye fixated on; try it first, then the text after.
	return (
		scanShrinking(source, snippet.slice(0, offsetInSnippet), true) ??
		scanShrinking(source, snippet.slice(offsetInSnippet), false)
	);
}

/**
 * Search for progressively shorter pieces of `text` in `source`. With
 * `fromEnd`, pieces are tails of `text` and the returned offset points just
 * past the match (cursor after the anchor); otherwise pieces are heads and
 * the offset points at the match start.
 */
function scanShrinking(
	source: string,
	text: string,
	fromEnd: boolean
): number | null {
	for (let len = text.length; len >= MIN_SNIPPET_CHARS; len -= 4) {
		const piece = (fromEnd ? text.slice(-len) : text.slice(0, len)).trim();
		if (piece.length < MIN_SNIPPET_CHARS) continue;
		const idx = source.indexOf(piece);
		if (idx !== -1) return fromEnd ? idx + piece.length : idx;
	}
	return null;
}
