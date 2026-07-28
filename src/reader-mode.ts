import { MarkdownView, type Plugin, TFile } from "obsidian";
import { type ClickToEditSettings, isDisabled } from "./settings";
import { setViewMode } from "./view-mode";

export function registerReaderModeOnOpen(
	plugin: Plugin,
	getSettings: () => ClickToEditSettings
): void {
	plugin.registerEvent(
		plugin.app.workspace.on("file-open", (file) => {
			const settings = getSettings();
			if (isDisabled(settings)) return;
			if (!settings.openInReaderMode) return;
			if (!(file instanceof TFile) || file.extension !== "md") return;

			const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
			if (!view || view.file?.path !== file.path) return;
			if (settings.skipEmptyNotes && isNoteEmpty(view)) return;

			void setViewMode(view, "preview");
		})
	);
}

function isNoteEmpty(view: MarkdownView): boolean {
	const editor = view.editor;
	if (!editor) return true;
	for (let i = 0; i <= editor.lastLine(); i++) {
		if (editor.getLine(i).trim().length > 0) return false;
	}
	return true;
}
