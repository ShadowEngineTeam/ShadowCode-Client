import { isPhone } from '../mobile/app';

/**
 * Shadow Code does what these are for, or they need things that only VS Code has. A publisher means all of theirs.
 */
const INCLUDED:string[] = ['nadako.vshaxe', 'vshaxe', 'openfl.lime-vscode-extension'];

export function isIncluded(id:string):boolean
{
	return INCLUDED.some((included) => id.toLowerCase() === included || id.toLowerCase().startsWith(`${included}.`));
}

export const defaultSettings:Record<string, unknown> = {
	'workbench.colorTheme': 'Default Dark Modern',
	'workbench.iconTheme': 'vs-seti',
	'extensions.ignoreRecommendations': true,
	'extensions.showRecommendationsOnlyOnDemand': true,
	'files.autoSave': 'off',
	'files.exclude': {'**/.git': true, '**/.DS_Store': true, '**/Thumbs.db': true, '.shadowcode': true},
	// Ours, see source/project/Git.hx. The path of another one works too, for SSH keys and such.
	'git.path': 'libgit2',
	// Both need a file that Git starts, which has to talk to us then
	'git.useIntegratedAskPass': false,
	'git.useEditorAsCommitInput': false,
	// The menu would disappear in full screen with classic
	'window.menuBarVisibility': 'visible',
	'window.title': '${rootName}${separator}${dirty}${activeEditorShort}'
};

/**
 * VSCode elements to hide since they won't be used in here.
 */
export const defaultLayout:Record<string, unknown> = {
	'workspaces.dontPromptToOpen': true,
	// What a suggestion does, next to the list. Phones have no room for it with the keyboard, an arrow opens it there.
	expandSuggestionDocs: !isPhone,
	'workbench.statusbar.hidden': JSON.stringify(['status.workbench.keyboardLayout'])
};

/**
 * Only products of Microsoft can use the marketplace of VS Code, this is the open one.
 */
export const extensionsGallery = {
	serviceUrl: 'https://open-vsx.org/vscode/gallery',
	resourceUrlTemplate: 'https://open-vsx.org/vscode/unpkg/{publisher}/{name}/{version}/{path}',
	extensionUrlTemplate: 'https://open-vsx.org/vscode/gallery/{publisher}/{name}/latest',
	controlUrl: '',
	nlsBaseUrl: ''
};
