/**
 * On top of the default settings.
 */
export const phoneSettings:Record<string, unknown> = {
	'breadcrumbs.enabled': false,
	// Android keyboards only work well with a real text field
	'editor.editContext': false,
	'editor.contextmenu': false,
	'editor.dragAndDrop': false,
	'editor.folding': false,
	'editor.fontSize': 14,
	'editor.glyphMargin': false,
	'editor.lineDecorationsWidth': 8,
	'editor.lineNumbersMinChars': 3,
	'editor.links': false,
	'editor.minimap.enabled': false,
	'editor.hideCursorInOverviewRuler': true,
	'editor.overviewRulerBorder': false,
	'editor.overviewRulerLanes': 0,
	'editor.padding.bottom': 80,
	'editor.scrollbar.horizontalScrollbarSize': 6,
	'editor.scrollbar.verticalScrollbarSize': 10,
	'editor.stickyScroll.enabled': false,
	'editor.suggest.preview': false,
	'explorer.compactFolders': false,
	'workbench.editor.editorActionsLocation': 'hidden',
	'workbench.editor.pinnedTabsOnSeparateRow': false,
	'workbench.editor.tabSizing': 'fit',
	// This layout has no place for those
	'workbench.editor.useModal': 'off',
	// They open from tapping and stay
	'workbench.hover.delay': 60000,
	'workbench.tree.indent': 16
};
