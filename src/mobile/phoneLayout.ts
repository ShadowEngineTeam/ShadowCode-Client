import { attachPart, onPartVisibilityChange } from '@codingame/monaco-vscode-views-service-override';
import { getService, ICommandService, IEditorGroupsService, IEditorService } from '@codingame/monaco-vscode-api';
import { setPartVisibility } from '@codingame/monaco-vscode-api/service-override/tools/views';
import { Parts } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/layout/browser/layoutService';
import { IViewDescriptorService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/common/views.service';
import { ViewContainerLocation } from '@codingame/monaco-vscode-api/vscode/vs/workbench/common/views';
import { IPaneCompositePartService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/panecomposite/browser/panecomposite.service';
import { Color } from '@codingame/monaco-vscode-api/vscode/vs/base/common/color';
import { IThemeService } from '@codingame/monaco-vscode-api/vscode/vs/platform/theme/common/themeService.service';
import type { IColorTheme } from '@codingame/monaco-vscode-api/vscode/vs/platform/theme/common/themeService';
import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { showMessage } from './app';
import { createButton, createElement as create } from './elements';
import { createExtensionButtons } from './extensionButtons';
import { registerKeys } from './keys';
import { closePage } from './page';
import { type RecentFolder, getRecent } from './recent';
import { isDocument } from './documents';
import { showNotifications } from './notifications';
import { getEditor } from './selection';
import { registerTouch } from './touch';

type MenuEntry = [icon:string, name:string, command:string];

const MENU:MenuEntry[] = [
	['file', 'Open File', 'shadowCode.openFile'],
	['folder-opened', 'Open Folder', 'shadowCode.openFolder'],
	['add', 'New Mod', 'shadowCode.newMod'],
	['package', 'Switch Mod', 'shadowCode.switchMod'],
	['search', 'Find', 'actions.find'],
	['replace', 'Replace', 'editor.action.startFindReplaceAction'],
	['search-fuzzy', 'Search in Files', 'workbench.action.findInFiles'],
	['source-control', 'Source Control', 'workbench.view.scm'],
	['list-ordered', 'Go to Line', 'workbench.action.gotoLine'],
	['symbol-method', 'Go to Symbol', 'workbench.action.gotoSymbol'],
	['go-to-file', 'Go to Definition', 'editor.action.revealDefinition'],
	['lightbulb', 'Quick Fix', 'editor.action.quickFix'],
	['edit', 'Rename Symbol', 'editor.action.rename'],
	['word-wrap', 'Word Wrap', 'editor.action.toggleWordWrap'],
	['extensions', 'Extensions', 'shadowCode.extensions'],
	['output', 'Output', 'workbench.panel.output.focus'],
	['discard', 'Restore Backup', 'shadowCode.restoreBackup'],
	['terminal', 'All Commands', 'workbench.action.showCommands'],
	['settings-gear', 'Settings', 'shadowCode.settings'],
	['info', 'About', 'shadowCode.about']
];

/**
 * The ones that do something while nothing is open.
 */
const STARTS:Set<string> = new Set(['shadowCode.openFile', 'shadowCode.openFolder', 'shadowCode.newMod', 'shadowCode.switchMod', 'shadowCode.extensions', 'shadowCode.settings', 'shadowCode.about', 'workbench.action.showCommands']);

/**
 * The layout for phones: the editor with a bar above and below it, and the files in a drawer.
 */
export async function createPhoneLayout(app:AppInfo, bridge:Bridge):Promise<void>
{
	document.documentElement.classList.add('phone');

	const commands:ICommandService = await getService(ICommandService);
	const composites:IPaneCompositePartService = await getService(IPaneCompositePartService);
	const run = (command:string, ...args:unknown[]):void => void commands.executeCommand(command, ...args);

	const name:string = app.hasFolder ? app.name : 'Shadow Code';
	const layout:HTMLElement = create(document.getElementById('workbench')!, 'div', `phone-layout${app.hasFolder ? '' : ' phone-no-folder'}${app.isDocuments ? ' phone-documents' : ''}`);
	const header:HTMLElement = create(layout, 'header', 'phone-header');
	createButton(header, 'menu', 'Files', openFiles);
	const title:HTMLElement = create(header, 'div', 'phone-title');
	const file:HTMLElement = create(title, 'div', 'phone-file', name);
	const path:HTMLElement = create(title, 'div', 'phone-path');
	const build:HTMLButtonElement = createButton(header, 'play', 'Build', async () =>
	{
		build.disabled = true;
		progress.hidden = false;
		await commands.executeCommand('shadowCode.build').catch(() => {});
		build.disabled = false;
		progress.hidden = true;
	});
	build.id = 'phone-build';
	const progress:HTMLElement = create(header, 'div', 'phone-progress');
	progress.hidden = true;
	createButton(header, 'kebab-vertical', 'More', () => setMenu(true));

	const editorPart:HTMLElement = create(layout, 'main', 'phone-editor');
	const panel:HTMLElement = create(layout, 'section', 'phone-panel');
	createButton(panel, 'close', 'Close', () => run('workbench.action.closePanel')).classList.add('phone-panel-close');
	const panelContent:HTMLElement = create(create(panel, 'div', 'phone-panel-content'), 'div', 'phone-part');
	registerKeys(create(layout, 'div', 'phone-keys'), run);
	createToolbar(create(layout, 'nav', 'phone-toolbar'), run, openFiles);

	const shade:HTMLElement = create(layout, 'div', 'phone-shade');
	shade.hidden = true;
	shade.addEventListener('click', closeAll);

	const drawer:HTMLElement = create(layout, 'aside', 'phone-drawer');
	const drawerHeader:HTMLElement = create(drawer, 'div', 'phone-drawer-header');
	createButton(drawerHeader, 'arrow-left', 'Back', closeAll).classList.add('phone-drawer-back');
	const drawerTitle:HTMLElement = create(drawerHeader, 'span', '', name);
	createButton(drawerHeader, 'new-file', 'New File', () => run('explorer.newFile'));
	createButton(drawerHeader, 'new-folder', 'New Folder', () => run('explorer.newFolder'));
	createButton(drawerHeader, 'cloud-upload', 'Add Files', () => run('shadowCode.addFiles'));
	const drawerContent:HTMLElement = create(create(drawer, 'div', 'phone-drawer-content'), 'div', 'phone-part');

	const menu:HTMLElement = create(layout, 'div', 'phone-menu');
	menu.hidden = true;
	const updateExtensionButtons:()=>void = await createExtensionButtons(menu, closeAll);
	for (const [icon, name, command] of MENU)
	{
		const button:HTMLButtonElement = createButton(menu, icon, name, () =>
		{
			closeAll();
			// Not for the others, the keyboard would open and close the panel
			if (/^(actions|editor)\./.test(command) || /goto/.test(command))
				getEditor()?.focus();
			// They would do nothing
			if (getEditor()?.getAction(command)?.isSupported() === false)
			{
				showMessage(`${name} isn't available here`);
				return;
			}
			if (command === 'workbench.action.findInFiles' || command === 'workbench.view.scm')
			{
				drawer.classList.add('other');
				drawer.classList.toggle('full', command === 'workbench.view.scm');
				drawerTitle.textContent = name;
				setDrawer(true);
			}
			run(command);
		});
		create(button, 'span', '', name);
		button.classList.toggle('phone-start-entry', STARTS.has(command));
	}

	function setDrawer(open:boolean):void
	{
		drawer.classList.toggle('open', open);
		shade.hidden = !open;
		if (open)
			closeKeyboard();
	}

	async function openFiles():Promise<void>
	{
		drawer.classList.remove('other', 'full');
		drawerTitle.textContent = name;
		setDrawer(true);
		await composites.openPaneComposite('workbench.view.explorer', ViewContainerLocation.Sidebar);
	}

	function setMenu(open:boolean):void
	{
		if (open)
			updateExtensionButtons();
		menu.hidden = !open;
		shade.hidden = !open;
		if (open)
			closeKeyboard();
	}

	function closeAll():void
	{
		setDrawer(false);
		setMenu(false);
	}

	// Go to Symbol does the same, and without it the files need no title
	const views:IViewDescriptorService = await getService(IViewDescriptorService);
	views.getViewContainerModel(views.getViewContainerById('workbench.view.explorer')!).setVisible('outline', false);

	attachPart(Parts.EDITOR_PART, editorPart);
	const welcome:HTMLElement | null = app.hasFolder ? null : createWelcome(editorPart, run, await getRecent(bridge, app));
	if (!app.hasFolder)
		createWelcome(drawer, run, []);
	attachPart(Parts.SIDEBAR_PART, drawerContent);
	attachPart(Parts.PANEL_PART, panelContent);
	onPartVisibilityChange(Parts.PANEL_PART, (visible) => panel.hidden = !visible);
	panel.hidden = true;
	// It counts as open at first, nothing could open it then
	setPartVisibility(Parts.PANEL_PART, false);

	const editors:IEditorService = await getService(IEditorService);
	const showTitle = ():void =>
	{
		const opened:string | undefined = editors.activeEditor?.getName();
		file.textContent = opened ?? name;
		if (welcome)
			welcome.hidden = editors.activeEditor !== undefined;
		layout.classList.toggle('phone-start', welcome?.hidden === false);
		const resource = editors.activeEditor?.resource;
		path.textContent = resource?.scheme === 'file' ? resource.path.replace(`${app.root}/`, '') : '';
	};
	editors.onDidActiveEditorChange(() =>
	{
		showTitle();
		if (editors.activeEditor)
			closeAll();
	});
	showTitle();

	followKeyboard(() =>
	{
		// There's only room for the code then
		if (!panel.hidden && editorPart.contains(document.activeElement))
			run('workbench.action.closePanel');
	});
	await registerTouch();
	await showNotifications(layout);
	await keepOneGroup();

	const themes:IThemeService = await getService(IThemeService);
	const showColor = (theme:IColorTheme):void =>
	{
		const color:Color | undefined = theme.getColor('sideBar.background');
		if (color)
			window.shadowCodeApp?.setBarColor(Color.Format.CSS.formatHex(color));
	};
	themes.onDidColorThemeChange(showColor);
	showColor(themes.getColorTheme());

	// The back button of the phone, the app only leaves when this didn't use it
	window.shadowCodeBack = () =>
	{
		if (closePage())
			return true;

		if (document.querySelector<HTMLElement>('.quick-input-widget')?.offsetHeight)
		{
			run('workbench.action.closeQuickOpen');
			return true;
		}

		if (!shade.hidden)
		{
			closeAll();
			return true;
		}

		if (!panel.hidden)
		{
			run('workbench.action.closePanel');
			return true;
		}

		return false;
	};
}

/**
 * There's no room for two next to each other.
 */
async function keepOneGroup():Promise<void>
{
	const groups:IEditorGroupsService = await getService(IEditorGroupsService);
	const {mainPart}:IEditorGroupsService = groups;
	mainPart.addGroup = () => mainPart.activeGroup;
}

/**
 * What VS Code shows while no folder is open.
 */
function createWelcome(parent:HTMLElement, run:(command:string, ...args:unknown[])=>void, recent:RecentFolder[]):HTMLElement
{
	const welcome:HTMLElement = create(parent, 'div', 'phone-welcome');
	// Like the empty editor that is under it
	welcome.addEventListener('dblclick', ({target}) =>
	{
		if (!(target as HTMLElement).closest('button'))
			run('workbench.action.files.newUntitledFile');
	});
	create(welcome, 'p', '', 'You have not opened a folder yet.');
	const add = (icon:string, name:string, details:string, command:string, ...args:unknown[]):void =>
	{
		const button:HTMLButtonElement = createButton(welcome, icon, name, () => run(command, ...args));
		const text:HTMLElement = create(button, 'span', 'phone-welcome-text', name);
		if (details)
			create(text, 'small', '', details);
	};
	add('folder-opened', 'Open Folder', '', 'shadowCode.openFolder');
	add('add', 'New Mod', '', 'shadowCode.newMod');
	if (recent.length > 0)
		create(welcome, 'h2', '', 'Recent');
	for (const entry of recent)
		add('folder', entry.folder.slice(entry.folder.lastIndexOf('/') + 1), isDocument(entry.folder) ? 'From another app' : entry.folder, 'shadowCode.openFolder', entry);

	return welcome;
}

function closeKeyboard():void
{
	(document.activeElement as HTMLElement | null)?.blur();
	window.shadowCodeApp?.setKeyboard(false);
}

/**
 * The page gets smaller while the keyboard is open, there's no other way to know.
 */
function followKeyboard(onOpen:()=>void):void
{
	let wasOpen:boolean = false;
	const update = ():void =>
	{
		const isOpen:boolean = innerHeight < screen.height * 0.75;
		document.documentElement.classList.toggle('phone-typing', isOpen);
		if (isOpen && !wasOpen)
			onOpen();
		wasOpen = isOpen;
	};
	// Text fields of other things don't need the symbols
	const updateFocus = ():void => void document.documentElement.classList.toggle('phone-coding', document.activeElement?.matches('.inputarea') === true);
	document.addEventListener('focusin', updateFocus);
	document.addEventListener('focusout', () => setTimeout(updateFocus));
	window.addEventListener('resize', update);
	screen.orientation.addEventListener('change', update);
	update();
}

function createToolbar(bar:HTMLElement, run:(command:string)=>void, openFiles:()=>void):void
{
	createButton(bar, 'files', 'Files', openFiles);
	createButton(bar, 'discard', 'Undo', () => run('undo'));
	createButton(bar, 'redo', 'Redo', () => run('redo'));
	createButton(bar, 'search', 'Find', () => run('actions.find'));
	const problems:HTMLButtonElement = createButton(bar, 'warning', 'Problems', () => run('workbench.actions.view.problems'));
	create(problems, 'span', 'phone-badge').hidden = true;
	createButton(bar, 'save', 'Save', () => run('workbench.action.files.save')).id = 'phone-save';
}

/**
 * What needs the extension API, which is only there later.
 */
export function followProject(api:typeof vscode):void
{
	const save:HTMLButtonElement = document.querySelector('#phone-save')!;
	const showUnsaved = ():void =>
	{
		save.disabled = !api.workspace.textDocuments.some(({isDirty}) => isDirty);
	};
	api.workspace.onDidChangeTextDocument(showUnsaved);
	api.workspace.onDidSaveTextDocument(showUnsaved);
	showUnsaved();

	const badge:HTMLElement = document.querySelector('.phone-badge')!;
	api.languages.onDidChangeDiagnostics(() =>
	{
		const errors:number = api.languages.getDiagnostics().flatMap(([, found]) => found).filter(({severity}) => severity === api.DiagnosticSeverity.Error).length;
		badge.textContent = `${errors}`;
		badge.hidden = errors === 0;
	});
}
