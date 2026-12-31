import type * as vscode from 'vscode';
import { showDone } from '../mobile/app';
import { getAccount, signIn, signOut } from './account';
import { getSync, setSync, sync } from './sync';

export function registerGitHubCommands(api:typeof vscode):void
{
	api.commands.registerCommand('shadowCode.signIn', async () =>
	{
		const account = getAccount() ?? await signIn(api);
		if (account)
			showDone(api, `Signed in as ${account.name}`);
	});
	api.commands.registerCommand('shadowCode.signOut', signOut);
	api.commands.registerCommand('shadowCode.toggleSync', () => setSync(!getSync().isOn));
	api.commands.registerCommand('shadowCode.syncNow', () => getSync().isOn ? sync(true) : setSync(true));
}
