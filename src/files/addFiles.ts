import type * as vscode from 'vscode';
import type { AppInfo } from '../bridge/protocol';
import { toFileUri } from './paths';
import { showDone } from '../mobile/app';

/**
 * Copies files from anywhere on the device into the project, with the file dialog of the system.
 */
export function registerAddFiles(api:typeof vscode, app:AppInfo):void
{
	const input:HTMLInputElement = document.createElement('input');
	input.type = 'file';
	input.multiple = true;
	input.addEventListener('change', async () =>
	{
		const files:File[] = [...input.files!];
		input.value = '';
		if (files.length === 0)
			return;

		try
		{
			await add(files);
		}
		catch (error)
		{
			api.window.showErrorMessage(`The files could not be added: ${(error as Error).message}`);
		}
	});

	async function add(files:File[]):Promise<void>
	{
		const folder:string | undefined = await api.window.showQuickPick(await findFolders(''), {title: files.length === 1 ? `Add ${files[0]!.name} to` : `Add ${files.length} files to`});
		if (folder === undefined)
			return;

		for (const file of files)
		{
			const target:vscode.Uri = toFileUri(`${app.root}/${folder}/${file.name}`);
			if (await exists(target) && await api.window.showWarningMessage(`${folder}/${file.name} already exists.`, {modal: true}, 'Replace') !== 'Replace')
				continue;

			await api.workspace.fs.writeFile(target, new Uint8Array(await file.arrayBuffer()));
		}
		showDone(api, `Added to ${folder}`);
	}

	async function exists(uri:vscode.Uri):Promise<boolean>
	{
		return await api.workspace.fs.stat(uri).then(() => true, () => false);
	}

	/**
	 * Every folder of the project, the ones for assets first.
	 */
	async function findFolders(parent:string):Promise<string[]>
	{
		const entries:[string, vscode.FileType][] = await api.workspace.fs.readDirectory(toFileUri(`${app.root}/${parent}`));
		const names:string[] = entries.filter(([name, type]) => type === api.FileType.Directory && !name.startsWith('.')).map(([name]) => parent === '' ? name : `${parent}/${name}`).sort();

		return (await Promise.all(names.map(async (name) => [name, ...await findFolders(name)]))).flat();
	}

	api.commands.registerCommand('shadowCode.addFiles', () => input.click());
}
