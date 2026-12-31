import { getService, ISecretStorageService } from '@codingame/monaco-vscode-api';
import { ExtensionHostKind, registerExtension } from '@codingame/monaco-vscode-api/extensions';
import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import { writeClipboard } from '../mobile/app';

const USE_TOKEN:string = 'Use a Token';
const KEY:string = 'github.session';

/**
 * For Settings Sync. Extensions ask for more when they need it.
 */
const SCOPES:string[] = ['gist', 'read:user'];

/**
 * Shadow Code on GitHub, it's not a secret.
 */
const CLIENT_ID:string = 'Ov23liJ9AnQmYObVS9h2';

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
export async function registerAccount(api:typeof vscode, bridge:Bridge):Promise<void>
{
	secrets = await getService(ISecretStorageService);
	current = JSON.parse(await secrets.get(KEY) ?? 'null');

	const own:typeof vscode = await registerExtension({
		name: 'github-authentication',
		publisher: 'vscode',
		version: '1.0.0',
		engines: {vscode: '*'},
		contributes: {authentication: [{id: 'github', label: 'GitHub'}, {id: 'github-enterprise', label: 'GitHub Enterprise'}]}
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
			const account:Account | null = await signIn(api, bridge, scopes);
			if (!account)
				throw new Error('Canceled');

			return toSession(account, scopes);
		},
		removeSession: signOut
	}, {supportsMultipleAccounts: false});
	// Pull Requests waits for this one too, and doesn't start without it
	own.authentication.registerAuthenticationProvider('github-enterprise', 'GitHub Enterprise', {
		onDidChangeSessions: new own.EventEmitter<vscode.AuthenticationProviderAuthenticationSessionsChangeEvent>().event,
		getSessions: async () => [],
		createSession: async () => { throw new Error('Shadow Code can only sign in to github.com'); },
		removeSession: async () => {}
	});
}

/**
 * Bigger ones include the smaller, like repo has repo:status.
 */
export function hasScopes({scopes}:Pick<Account, 'scopes'>, wanted:readonly string[]):boolean
{
	return scopes === null || wanted.every((scope) => scopes.includes(scope) || scopes.includes(scope.split(':')[0]!) || (scope.startsWith('read:') && [`write:${scope.slice(5)}`, `admin:${scope.slice(5)}`, scope.slice(5)].some((bigger) => scopes.includes(bigger))));
}

interface DeviceCode
{
	device_code:string;
	user_code:string;
	verification_uri:string;
	/**
	 * In seconds, like how often GitHub wants to be asked.
	 */
	expires_in:number;
	interval:number;
}

/**
 * Shows a code that is typed on GitHub.
 */
export async function signIn(api:typeof vscode, bridge:Bridge, wanted:readonly string[] = []):Promise<Account | null>
{
	const scopes:string[] = [...new Set([...SCOPES, ...current?.scopes ?? [], ...wanted])];
	let code:DeviceCode;
	try
	{
		code = await askLogin<DeviceCode>(bridge, 'device/code', {client_id: CLIENT_ID, scope: scopes.join(' ')});
	}
	catch (error)
	{
		const other:string | undefined = await api.window.showErrorMessage(`The login of GitHub doesn't work: ${(error as Error).message}`, USE_TOKEN);

		return other ? await useToken(api, scopes, wanted) : null;
	}

	const choice:string | undefined = await api.window.showInformationMessage(`Your code: ${code.user_code}`, {modal: true, detail: 'GitHub asks for this code. It will be copied, so you can paste it there.'}, 'Copy and Open GitHub', USE_TOKEN);
	if (!choice)
		return null;
	if (choice === USE_TOKEN)
		return await useToken(api, scopes, wanted);

	await writeClipboard(code.user_code);
	window.open(code.verification_uri, '_blank', 'noreferrer');
	const token:string | null = await api.window.withProgress({location: api.ProgressLocation.Notification, title: `Waiting for GitHub, your code is ${code.user_code}`, cancellable: true}, (_, cancel) => waitForToken(bridge, code, cancel));
	if (!token)
		return null;

	const account:Account = await check(token);
	if (!hasScopes(account, wanted))
		throw new Error(`GitHub didn't allow everything that is needed: ${wanted.join(', ')}`);

	await save(account);

	return account;
}

async function waitForToken(bridge:Bridge, {device_code, expires_in, interval}:DeviceCode, cancel:vscode.CancellationToken):Promise<string | null>
{
	const end:number = Date.now() + expires_in * 1000;
	let wait:number = interval;
	while (Date.now() < end)
	{
		await new Promise<void>((resolve) =>
		{
			const timer:ReturnType<typeof setTimeout> = setTimeout(resolve, wait * 1000);
			cancel.onCancellationRequested(() =>
			{
				clearTimeout(timer);
				resolve();
			});
		});
		if (cancel.isCancellationRequested)
			return null;

		try
		{
			return (await askLogin<{ access_token:string }>(bridge, 'oauth/access_token', {client_id: CLIENT_ID, device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code'})).access_token;
		}
		catch (error)
		{
			switch ((error as LoginError).code)
			{
				// The internet can be gone for a moment, while the other app is open
				case 'unreachable':
				case 'authorization_pending':
					break;
				case 'slow_down':
					wait += 5;
					break;
				case 'access_denied':
					return null;
				default:
					throw error;
			}
		}
	}

	throw new Error('The code is too old, try it again.');
}

class LoginError extends Error
{
	public constructor(public readonly code:string, message:string)
	{
		super(message);
	}
}

let nextId:number = 0;

async function askLogin<T>(bridge:Bridge, path:string, params:object):Promise<T>
{
	const body:string = JSON.stringify(params);
	const phone:typeof window.shadowCodeApp = window.shadowCodeApp;
	const text:string | null = phone ? await new Promise((resolve) =>
	{
		const id:number = nextId++;
		window.shadowCodeLogin = (answered, text) => answered === id && resolve(text);
		phone.login(id, path, body);
	}) : await bridge.request('github.login', {path, body}).then((answer) => answer.text, () => null);
	if (text === null)
		throw new LoginError('unreachable', 'GitHub could not be reached');

	let answer:T & { error?:string; error_description?:string };
	try
	{
		answer = JSON.parse(text);
	}
	catch
	{
		throw new LoginError('unreadable', 'GitHub answered with something unknown');
	}
	if (answer.error)
		throw new LoginError(answer.error, answer.error_description ?? answer.error);

	return answer;
}

/**
 * For when the other login doesn't work, or shouldn't have access to everything.
 */
async function useToken(api:typeof vscode, scopes:string[], wanted:readonly string[]):Promise<Account | null>
{
	const choice:string | undefined = await api.window.showInformationMessage('Sign in with a token', {modal: true, detail: '"Get Token" opens GitHub with everything filled in: press Generate token at the bottom there, copy it, and come back.'}, 'Get Token', 'I Have One');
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
