import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import { showDone } from '../mobile/app';
import { getAccount, signIn, signOut } from './account';
import { getSync, setSync, sync } from './sync';

export function registerGitHubCommands(api:typeof vscode, bridge:Bridge):void
{
	api.commands.registerCommand('shadowCode.signIn', async () =>
	{
		const account = getAccount() ?? await signIn(api, bridge).catch((error) => void api.window.showErrorMessage(`GitHub: ${error.message}`));
		if (account)
			showDone(api, `Signed in as ${account.name}`);
	});
	api.commands.registerCommand('shadowCode.signOut', signOut);
	api.commands.registerCommand('shadowCode.toggleSync', () => setSync(!getSync().isOn));
	api.commands.registerCommand('shadowCode.syncNow', () => getSync().isOn ? sync(true) : setSync(true));
}
