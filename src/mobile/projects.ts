import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { chooseFile, waitForPhone } from '../files/dialogs';
import { toFileUri } from '../files/paths';
import { showAbout } from './about';
import { isDocument } from './documents';
import { getWebRoot, isWeb, setMod } from '../web/web';
import { showExtensions } from './extensionsPage';
import { showSettings } from './settingsPage';
import { type RecentFolder, rememberRecent } from './recent';

/**
 * Opening files and folders. Like in VS Code, the editor has one folder and starts again for another one.
 */
export function registerProjects(api:typeof vscode, bridge:Bridge, app:AppInfo):void
{
	const getRoot = ():string | undefined => isWeb ? getWebRoot() : window.shadowCodeApp?.getRoot();
	const getProjects = ():string => `${getRoot()}/projects`;

	async function open(folder:string, mod:string):Promise<void>
	{
		if (folder === app.root)
			return;

		try
		{
			// The page forgets what isn't saved
			if (!await api.workspace.saveAll())
				return;

			if (isWeb)
				setMod(mod.slice(mod.lastIndexOf('/') + 1));
			else
				await bridge.request('project.open', {folder: isDocument(folder) ? '' : folder, mod: mod || null});
			window.shadowCodeApp?.remember(folder, mod);
			await rememberRecent(bridge, app, {folder, mod});
			location.reload();
		}
		catch (error)
		{
			api.window.showErrorMessage(`The folder could not be opened: ${(error as Error).message}`);
		}
	}

	/**
	 * Shadow Engine keeps the code of mods/name in projects/name. Other folders can only be edited.
	 */
	async function openFolder(folder:string):Promise<void>
	{
		const mods:string = folder.replace(/\/projects\/[^/]+$/, '/mods');
		const isMod:boolean = mods !== folder && await bridge.request('fs.stat', {path: mods}).then(({type}) => type === 'directory', () => false);
		await open(folder, isMod ? mods + folder.slice(folder.lastIndexOf('/')) : '');
	}

	const openMod = (name:string):Promise<void> => open(`${getProjects()}/${name}`, `${getRoot()}/mods/${name}`);

	function openLast():void
	{
		const [folder, mod]:[string, string] = JSON.parse(window.shadowCodeApp?.getLast() ?? '["", ""]');
		if (folder)
			open(folder, mod);
	}

	window.shadowCodeOpen = openLast;
	openLast();
	api.commands.registerCommand('shadowCode.extensions', () => showExtensions(api));
	api.commands.registerCommand('shadowCode.settings', () => showSettings(api));
	api.commands.registerCommand('shadowCode.about', () => showAbout(app));
	api.commands.registerCommand('shadowCode.openFile', async () =>
	{
		if (isWeb)
		{
			await api.commands.executeCommand('workbench.action.files.openFile');

			return;
		}

		const file:string | null = await chooseFile(bridge, false, '');
		if (file !== null)
			await api.commands.executeCommand('vscode.open', toFileUri(file));
	});

	api.commands.registerCommand('shadowCode.openFolder', async (recent?:RecentFolder) =>
	{
		if (recent)
		{
			await open(recent.folder, recent.mod);
			return;
		}

		if (isWeb)
		{
			await api.commands.executeCommand('shadowCode.switchMod');

			return;
		}

		const folder:string | null = await waitForPhone((phone) => phone.choose(true));
		if (folder !== null)
			await openFolder(folder);
	});

	api.commands.registerCommand('shadowCode.newMod', async () =>
	{
		const name:string | undefined = await api.window.showInputBox({
			title: 'New Mod',
			placeHolder: 'Name of the mod',
			validateInput: (value) => /^[\p{L}\p{N}_-][\p{L}\p{N} ._-]*$/u.test(value.trim()) ? undefined : 'Only letters, numbers, spaces, - and _ can be used'
		});
		if (name)
			await openMod(name.trim());
	});

	api.commands.registerCommand('shadowCode.switchMod', async () =>
	{
		const entries:[string, vscode.FileType][] = await Promise.resolve(api.workspace.fs.readDirectory(toFileUri(getProjects()))).catch(() => []);
		const names:string[] = entries.filter(([name, type]) => type === api.FileType.Directory && !name.startsWith('.')).map(([name]) => name).sort();
		if (names.length === 0)
		{
			api.window.showInformationMessage('There are no mods with code yet.');
			return;
		}

		const name:string | undefined = await api.window.showQuickPick(names, {title: 'Switch Mod', placeHolder: app.hasFolder ? app.name : ''});
		if (name)
			await openMod(name);
	});
}
