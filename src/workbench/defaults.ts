export const defaultSettings:Record<string, unknown> = {
	'workbench.colorTheme': 'Default Dark Modern',
	'workbench.iconTheme': 'vs-seti',
	'files.autoSave': 'off',
	'files.exclude': {'**/.git': true, '**/.DS_Store': true, '**/Thumbs.db': true, '.shadowcode': true},
	'window.menuBarVisibility': 'classic',
	'window.title': '${rootName}${separator}${dirty}${activeEditorShort}'
};

/**
 * VSCode elements to hide since they won't be used in here.
 */
export const defaultLayout:Record<string, unknown> = {
	'workbench.activity.showAccounts': false,
	'workspaces.dontPromptToOpen': true,
	'workbench.statusbar.hidden': JSON.stringify(['status.workbench.keyboardLayout'])
};
