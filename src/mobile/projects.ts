import type * as vscode from 'vscode';
import type { AppInfo } from '../bridge/protocol';
import { toFileUri } from '../files/paths';
import { showAbout } from './about';
import { showExtensions } from './extensionsPage';

/**
 * Opening something else than the current mod. The app starts again for that, it only has one project at a time.
 */
export function registerProjects(api:typeof vscode, app:AppInfo):void
{
	const parent:string = app.root.slice(0, app.root.lastIndexOf('/'));

	function open(folder:string):void
	{
		// The game keeps the code of mods/name in projects/name
		const mod:string = /\/projects\/[^/]+$/.test(folder) ? folder.replace(/\/projects\/([^/]+)$/, '/mods/$1') : '';
		window.shadowCodeApp?.openProject(folder, mod);
	}

	async function choose(folder:boolean):Promise<string | null>
	{
		return await new Promise((resolve) =>
		{
			window.shadowCodeChosen = resolve;
			window.shadowCodeApp?.choose(folder);
		});
	}

	api.commands.registerCommand('shadowCode.extensions', () => showExtensions(api));
	api.commands.registerCommand('shadowCode.about', () => showAbout(app));
	api.commands.registerCommand('shadowCode.openFile', async () =>
	{
		const file:string | null = await choose(false);
		if (file !== null)
			await api.commands.executeCommand('vscode.open', toFileUri(file));
	});

	api.commands.registerCommand('shadowCode.openFolder', async () =>
	{
		const folder:string | null = await choose(true);
		if (folder !== null && folder !== app.root)
			open(folder);
	});

	api.commands.registerCommand('shadowCode.newMod', async () =>
	{
		const name:string | undefined = await api.window.showInputBox({
			title: 'New Mod',
			placeHolder: 'Name of the mod',
			validateInput: (value) => /^[\p{L}\p{N}_-][\p{L}\p{N} ._-]*$/u.test(value.trim()) ? undefined : 'Only letters, numbers, spaces, - and _ can be used'
		});
		if (name)
			window.shadowCodeApp?.openMod(name.trim());
	});

	api.commands.registerCommand('shadowCode.switchMod', async () =>
	{
		const entries:[string, vscode.FileType][] = await api.workspace.fs.readDirectory(toFileUri(parent));
		const names:string[] = entries.filter(([name, type]) => type === api.FileType.Directory && !name.startsWith('.')).map(([name]) => name).sort();
		const name:string | undefined = await api.window.showQuickPick(names, {title: 'Switch Mod', placeHolder: app.name});
		if (name && name !== app.name)
			open(`${parent}/${name}`);
	});
}
