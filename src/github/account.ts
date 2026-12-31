import { getService, ISecretStorageService } from '@codingame/monaco-vscode-api';
import { ExtensionHostKind, registerExtension } from '@codingame/monaco-vscode-api/extensions';
import type * as vscode from 'vscode';

const KEY:string = 'github.session';

/**
 * What Settings Sync and most extensions for GitHub want.
 */
const SCOPES:string[] = ['repo', 'workflow', 'gist', 'read:user'];

export interface Account
{
	name:string;
	token:string;
	/**
	 * Null when GitHub doesn't tell, newer tokens have other permissions.
	 */
	scopes:string[] | null;
}

let current:Account | null = null;
let secrets:ISecretStorageService;
const listeners:Set<()=>void> = new Set();

export const getAccount = ():Account | null => current;

export function onAccountChange(listener:()=>void):()=>void
{
	listeners.add(listener);

	return () => listeners.delete(listener);
}

/**
 * The extension that VS Code has for this, others ask for it by name.
 */
export async function registerAccount(api:typeof vscode):Promise<void>
{
	secrets = await getService(ISecretStorageService);
	current = JSON.parse(await secrets.get(KEY) ?? 'null');

	const own:typeof vscode = await registerExtension({
		name: 'github-authentication',
		publisher: 'vscode',
		version: '1.0.0',
		engines: {vscode: '*'},
		contributes: {authentication: [{id: 'github', label: 'GitHub'}]}
	}, ExtensionHostKind.LocalProcess).getApi();
	const changes:vscode.EventEmitter<vscode.AuthenticationProviderAuthenticationSessionsChangeEvent> = new own.EventEmitter();
	const toSession = ({name, token}:Account, scopes:readonly string[] = []):vscode.AuthenticationSession => ({id: 'github', accessToken: token, account: {id: name, label: name}, scopes});
	let last:Account | null = current;
	onAccountChange(() =>
	{
		changes.fire({added: current ? [toSession(current)] : [], removed: last ? [toSession(last)] : [], changed: []});
		last = current;
	});
	own.authentication.registerAuthenticationProvider('github', 'GitHub', {
		onDidChangeSessions: changes.event,
		getSessions: async (scopes) => current && hasScopes(current, scopes ?? []) ? [toSession(current, scopes)] : [],
		async createSession(scopes)
		{
			const account:Account | null = await signIn(api, scopes);
			if (!account)
				throw new Error('Canceled');

			return toSession(account, scopes);
		},
		removeSession: signOut
	}, {supportsMultipleAccounts: false});
}

/**
 * Bigger ones include the smaller, like repo has repo:status.
 */
export function hasScopes({scopes}:Pick<Account, 'scopes'>, wanted:readonly string[]):boolean
{
	return scopes === null || wanted.every((scope) => scopes.includes(scope) || scopes.includes(scope.split(':')[0]!) || (scope.startsWith('read:') && [`write:${scope.slice(5)}`, `admin:${scope.slice(5)}`, scope.slice(5)].some((bigger) => scopes.includes(bigger))));
}

/**
 * GitHub only has its other login for registered apps, but everyone can make a token.
 */
export async function signIn(api:typeof vscode, wanted:readonly string[] = []):Promise<Account | null>
{
	const scopes:string[] = [...new Set([...SCOPES, ...wanted])];
	const choice:string | undefined = await api.window.showInformationMessage('Sign in to GitHub', {modal: true, detail: 'Shadow Code uses a token for that. "Get Token" opens GitHub with everything filled in: press Generate token at the bottom there, copy it, and come back.'}, 'Get Token', 'I Have One');
	if (!choice)
		return null;
	if (choice === 'Get Token')
		window.open(`https://github.com/settings/tokens/new?${new URLSearchParams({description: 'Shadow Code', scopes: scopes.join(',')})}`, '_blank', 'noreferrer');

	let found:Account | null = null;
	const typed:string | undefined = await api.window.showInputBox({
		title: 'Sign in to GitHub',
		prompt: 'Paste the token here. It stays on this device.',
		placeHolder: 'ghp_...',
		password: true,
		// It's in another app
		ignoreFocusOut: true,
		async validateInput(value)
		{
			found = null;
			const token:string = value.trim();
			if (token === '')
				return undefined;
			if (!/^(gh[a-z]_|github_pat_)\w{20,}$/.test(token))
				return 'This is not a token of GitHub';

			try
			{
				found = await check(token);
			}
			catch (error)
			{
				return (error as Error).message;
			}

			return hasScopes(found, wanted) ? undefined : `The token needs: ${wanted.join(', ')}`;
		}
	});
	if (!typed || !found)
		return null;

	await save(found);

	return found;
}

async function check(token:string):Promise<Account>
{
	const response:Response = await fetch('https://api.github.com/user', {headers: {Authorization: `Bearer ${token}`}}).catch(() =>
	{
		throw new Error('GitHub could not be reached');
	});
	if (!response.ok)
		throw new Error(response.status === 401 ? 'GitHub doesn\'t know this token, it could be old or incomplete' : `GitHub answered with ${response.status}`);

	return {name: (await response.json()).login, token, scopes: response.headers.get('X-OAuth-Scopes')?.split(',').map((scope) => scope.trim()) ?? null};
}

export async function signOut():Promise<void>
{
	await save(null);
}

async function save(account:Account | null):Promise<void>
{
	current = account;
	if (account)
		await secrets.set(KEY, JSON.stringify(account));
	else
		await secrets.delete(KEY);
	listeners.forEach((listener) => listener());
}
