import { getService, IEditorService, IFileDialogService } from '@codingame/monaco-vscode-api';
import { basename } from '@codingame/monaco-vscode-api/vscode/vs/base/common/resources';
import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import type { Bridge } from '../bridge/bridge';
import type { PhoneApp } from '../mobile/app';
import { isDocument } from '../mobile/documents';

/**
 * Uses the file dialogs of the system instead of VS Code's own list of files, that stays for systems without them.
 */
export async function useSystemDialogs(bridge:Bridge):Promise<void>
{
	const dialogs:IFileDialogService = await getService(IFileDialogService);
	const editors:IEditorService = await getService(IEditorService);
	// Read from the service itself it would always give these, it keeps what was read once
	const {pickFileToSave, showSaveDialog, showOpenDialog, pickFileAndOpen}:IFileDialogService = Object.getPrototypeOf(dialogs);

	/**
	 * Undefined when nothing was chosen, like VS Code wants it.
	 */
	async function choose(save:boolean, start:URI | undefined, getOther:()=>Promise<URI | undefined>):Promise<URI | undefined>
	{
		const path:string | null | undefined = await chooseFile(bridge, save, start?.scheme === 'file' ? start.fsPath : start ? basename(start) : '').catch(() => undefined);

		return path === undefined ? await getOther() : path === null ? undefined : URI.file(path);
	}

	dialogs.pickFileToSave = (start, ...rest) => choose(true, start, () => pickFileToSave.call(dialogs, start, ...rest));
	dialogs.showSaveDialog = (options) => choose(true, options.defaultUri, () => showSaveDialog.call(dialogs, options));
	dialogs.showOpenDialog = async (options) =>
	{
		if (options.canSelectFolders || options.canSelectMany)
			return await showOpenDialog.call(dialogs, options);

		let others:URI[] | undefined;
		const chosen:URI | undefined = await choose(false, options.defaultUri, async () => (others = await showOpenDialog.call(dialogs, options))?.[0]);

		return others ?? (chosen && [chosen]);
	};
	dialogs.pickFileAndOpen = async (options) =>
	{
		const chosen:URI | undefined = await choose(false, options.defaultUri, async () =>
		{
			await pickFileAndOpen.call(dialogs, options);

			return undefined;
		});
		if (chosen)
			await editors.openEditor({resource: chosen, options: {pinned: true}});
	};
}

/**
 * @return Null when nothing was chosen. Fails when the system has no file dialog.
 */
export async function chooseFile(bridge:Bridge, save:boolean, start:string):Promise<string | null>
{
	if (window.shadowCodeApp)
	{
		const path:string | null = await waitForPhone((phone) => save ? phone.saveAs(start.slice(start.lastIndexOf('/') + 1)) : phone.choose(false));
		if (path !== null && !isDocument(path))
			await bridge.request('fs.allow', {path});

		return path;
	}

	const answer:{ path:string | null } | null = await bridge.request('dialog.choose', {save, path: start});
	if (!answer)
		throw new Error('This system has no file dialog');

	return answer.path;
}

export function waitForPhone(open:(phone:PhoneApp)=>void):Promise<string | null>
{
	return new Promise((resolve) =>
	{
		window.shadowCodeChosen = resolve;
		open(window.shadowCodeApp!);
	});
}
