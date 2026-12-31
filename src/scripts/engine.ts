import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import { chooseFile } from '../files/dialogs';
import { canClose } from '../window/closePrompt';

/**
 * The names and classes of other engines, from the zip that the `shadowcode` folder of Shadow Engine makes in their source code.
 */
export function registerEngine(api:typeof vscode, bridge:Bridge):void
{
	api.commands.registerCommand('shadowCode.chooseEngine', async () =>
	{
		const path:string | null | void = await chooseFile(bridge, false, '').catch((error) => void api.window.showErrorMessage(error.message));
		if (!path)
			return;

		const choice:string | undefined = await api.window.showWarningMessage('Use this engine?', {modal: true, detail: `${path}\n\nOnly use one that you made yourself, or that is from someone you trust. Haxe can run code that's in it.`}, 'Use It');
		if (!choice || !await canClose())
			return;

		try
		{
			await bridge.request('engine.choose', {}, await bridge.request('fs.readFile', {path}));
			location.reload();
		}
		catch (error)
		{
			api.window.showErrorMessage((error as Error).message);
		}
	});
	api.commands.registerCommand('shadowCode.resetEngine', async () =>
	{
		if (!await canClose())
			return;

		await bridge.request('engine.reset');
		location.reload();
	});
}
