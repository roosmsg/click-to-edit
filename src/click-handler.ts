import { MarkdownView, type Plugin } from "obsidian";
import {
	type ClickToEditSettings,
	type ClickTrigger,
	isDisabled,
} from "./settings";
import { setViewMode } from "./view-mode";
import {
	caretFromPoint,
	captureClickAnchor,
	placeCursor,
} from "./click-anchor";

const CONTENTEDITABLE_SELECTOR = '[contenteditable="true"]';

// The inline title is contenteditable (rename affordance), but it counts as
// part of the clickable note area, so reading view exempts it from the
// interactive-element check.
const INLINE_TITLE_SELECTOR = ".inline-title";

const INTERACTIVE_SELECTOR = [
	"a",
	".internal-link",
	".external-link",
	".tag",
	"button",
	"input",
	"textarea",
	"select",
	".task-list-item-checkbox",
	".callout-fold",
	".callout.is-collapsible .callout-title",
	".collapse-indicator",
	".copy-code-button",
	".embed-title",
	".metadata-container",
	CONTENTEDITABLE_SELECTOR,
].join(",");

const NOTE_CONTAINER_SELECTOR =
	".markdown-source-view, .markdown-reading-view";

const DOC_BOUND_ATTR = "data-click-to-edit-bound";

export function registerClickToEdit(
	plugin: Plugin,
	getSettings: () => ClickToEditSettings
): void {
	const boundContainers = new WeakSet<HTMLElement>();
	const handledEvents = new WeakSet<Event>();

	// Two independent delivery paths guard against Obsidian's pop-out window
	// lifecycle; a per-event guard keeps a click from being handled twice.
	const onEvent = (evt: MouseEvent, trigger: ClickTrigger): void => {
		if (handledEvents.has(evt)) return;
		handledEvents.add(evt);
		handleClick(plugin, getSettings(), evt, trigger);
	};

	const listen = (el: HTMLElement | Document): void => {
		// The Document and HTMLElement overloads of registerDomEvent are
		// identical at runtime; collapse them behind one cast.
		const target = el as HTMLElement;
		plugin.registerDomEvent(target, "click", (evt: MouseEvent) => {
			onEvent(evt, "single");
		});
		plugin.registerDomEvent(target, "dblclick", (evt: MouseEvent) => {
			onEvent(evt, "double");
		});
	};

	// Path 1: listeners on each view's own container element. Element-bound
	// listeners travel with the leaf DOM when it is adopted into a pop-out
	// document (the pattern obsidian-tasks and dataview rely on).
	const bindView = (view: MarkdownView): void => {
		const containerEl = view.containerEl;
		if (boundContainers.has(containerEl)) return;
		boundContainers.add(containerEl);
		listen(containerEl);
	};

	// Path 2: listeners on each window's document. Creating a pop-out can
	// rebuild its document, which erases listeners but also replaces the
	// documentElement carrying the marker attribute - so a wiped document
	// re-registers on the next workspace event instead of being deduped
	// against a stale identity.
	const bindDocument = (doc: Document): void => {
		if (doc.documentElement.hasAttribute(DOC_BOUND_ATTR)) return;
		doc.documentElement.setAttribute(DOC_BOUND_ATTR, "1");
		listen(doc);
	};

	const bindLeafView = (view: MarkdownView): void => {
		bindView(view);
		bindDocument(view.containerEl.ownerDocument);
	};

	const bindEverything = (): void => {
		bindDocument(document);
		plugin.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView) bindLeafView(leaf.view);
		});
	};

	// Deferred (background) leaves get a fresh MarkdownView and container
	// when they load, so rebind on every event that can create or reveal a
	// view. active-leaf-change also fires when a pane gains focus, which
	// happens on mousedown - before the resulting click is dispatched.
	plugin.app.workspace.onLayoutReady(bindEverything);
	plugin.registerEvent(
		plugin.app.workspace.on("layout-change", bindEverything)
	);
	plugin.registerEvent(
		plugin.app.workspace.on("active-leaf-change", (leaf) => {
			if (leaf?.view instanceof MarkdownView) bindLeafView(leaf.view);
		})
	);
	plugin.registerEvent(
		plugin.app.workspace.on("window-open", (workspaceWindow) => {
			bindDocument(workspaceWindow.doc);
		})
	);
}

function handleClick(
	plugin: Plugin,
	settings: ClickToEditSettings,
	evt: MouseEvent,
	trigger: ClickTrigger
): void {
	if (isDisabled(settings)) return;
	if (settings.clickTrigger !== trigger) return;
	if (evt.button !== 0) return;
	if (evt.defaultPrevented) return;
	if (evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) return;

	const target = evt.target;
	if (!isElement(target)) return;

	const container = target.closest(NOTE_CONTAINER_SELECTOR);
	if (!container) return;

	if (container.classList.contains("markdown-source-view")) {
		if (trigger === "double") switchSourceToReader(plugin, target, evt);
		return;
	}
	switchReaderToSource(plugin, settings, target, container, evt, trigger);
}

function switchReaderToSource(
	plugin: Plugin,
	settings: ClickToEditSettings,
	target: Element,
	readingContainer: Element,
	evt: MouseEvent,
	trigger: ClickTrigger
): void {
	if (isBlockedInteractive(target, INLINE_TITLE_SELECTOR)) return;

	const view = findMarkdownViewForElement(plugin, target);
	if (!view || view.getMode() !== "preview") return;

	// Refuse to switch modes while any text is selected. Double clicks are
	// exempt: the double click itself selects a word.
	if (trigger === "single") {
		const selection = target.ownerDocument.getSelection();
		if (selection && selection.toString().length > 0) return;
	}

	// A double click normally selects a word. Once it is confirmed as the
	// configured trigger, suppress that default before replacing the preview.
	if (trigger === "double") evt.preventDefault();

	// Capture an anchor synchronously, while the rendered DOM is still mounted.
	const anchor = settings.cursorPosition === "click"
		? captureClickAnchor(
			caretFromPoint(evt, target.ownerDocument),
			readingContainer
		)
		: null;

	void setViewMode(view, "source")?.then(() => {
		placeCursor(view.editor, settings.cursorPosition, anchor);
	});
}

function switchSourceToReader(
	plugin: Plugin,
	target: Element,
	evt: MouseEvent
): void {
	// The editor surface itself is contenteditable; only bail on real
	// controls (checkboxes, fold arrows, buttons, ...) so double clicks on
	// text still toggle back to reading view.
	if (isBlockedInteractive(target, CONTENTEDITABLE_SELECTOR)) return;

	const view = findMarkdownViewForElement(plugin, target);
	if (!view || view.getMode() !== "source") return;

	// Prevent the editor from selecting a word before its DOM is replaced.
	evt.preventDefault();
	void setViewMode(view, "preview");
}

function isBlockedInteractive(
	target: Element,
	exemptSelector: string
): boolean {
	const interactive = target.closest(INTERACTIVE_SELECTOR);
	return !!interactive && !interactive.matches(exemptSelector);
}

function findMarkdownViewForElement(
	plugin: Plugin,
	element: Element
): MarkdownView | null {
	// Fast path: the clicked pane is almost always the active one, since
	// focus moves on mousedown.
	const active = plugin.app.workspace.getActiveViewOfType(MarkdownView);
	if (active?.containerEl.contains(element)) return active;

	let found: MarkdownView | null = null;
	plugin.app.workspace.iterateAllLeaves((leaf) => {
		if (
			!found &&
			leaf.view instanceof MarkdownView &&
			leaf.view.containerEl.contains(element)
		) {
			found = leaf.view;
		}
	});
	return found;
}

// No instanceof: each window has its own DOM constructors, and nodes moved
// into a pop-out keep the prototype chain of the window that CREATED them,
// so neither window's Element class matches every node. nodeType is the only
// realm-independent check.
function isElement(target: EventTarget | null): target is Element {
	return (target as Node | null)?.nodeType === Node.ELEMENT_NODE;
}
