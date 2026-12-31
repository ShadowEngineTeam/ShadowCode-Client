import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import { showDone } from '../mobile/app';
import { getAccount, onAccountChange, signIn, signOut } from './account';
import { getSync, setSync, sync } from './sync';

/**
 * The second one is for files that GitHub Actions runs.
 */
const REPOSITORY_SCOPES:string[] = ['repo', 'workflow'];

export function registerGitHubCommands(api:typeof vscode, bridge:Bridge):void
{
	api.commands.registerCommand('shadowCode.signIn', async () =>
	{
		const account = getAccount() ?? await signIn(api, bridge).catch((error) => void api.window.showErrorMessage(`GitHub: ${error.message}`));
		if (account)
			showDone(api, `Signed in as ${account.name}`);
	});

	const useAccount = ():unknown => bridge.request('git.account', {name: getAccount()?.name ?? '', token: getAccount()?.token ?? ''});
	useAccount();
	onAccountChange(useAccount);

	let isAsking:boolean = false;
	bridge.onEvent('git.login', async () =>
	{
		if (isAsking)
			return;

		isAsking = true;
		const choice:string | undefined = await api.window.showWarningMessage('GitHub needs you to sign in for this, with access to your repositories.', 'Sign In');
		const account = choice ? await signIn(api, bridge, REPOSITORY_SCOPES).catch((error) => void api.window.showErrorMessage(`GitHub: ${error.message}`)) : null;
		isAsking = false;
		if (account)
			showDone(api, 'Signed in, try it again now');
	});

	api.commands.registerCommand('shadowCode.signOut', signOut);
	api.commands.registerCommand('shadowCode.toggleSync', () => setSync(!getSync().isOn));
	api.commands.registerCommand('shadowCode.syncNow', () => getSync().isOn ? sync(true) : setSync(true));
}
