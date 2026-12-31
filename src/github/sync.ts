import { getService, IExtensionsWorkbenchService } from '@codingame/monaco-vscode-api';
import { CancellationToken } from '@codingame/monaco-vscode-api/vscode/vs/base/common/cancellation';
import type { IExtension } from '@codingame/monaco-vscode-api/vscode/vs/workbench/contrib/extensions/common/extensions';
import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { type Account, getAccount, onAccountChange, signIn } from './account';
import { compare, mergeLists } from './merge';

const FILES:string[] = ['settings.json', 'keybindings.json'];
const EXTENSIONS:string = 'extensions.json';

/**
 * Also how the gist is found on another device.
 */
const DESCRIPTION:string = 'Settings of Shadow Code';
const DELAY:number = 5000;

interface State
{
	isOn:boolean;
	/**
	 * What both sides had the last time, and when that was.
	 */
	base:Record<string, string>;
	time:number;
	user:string;
	/**
	 * Extensions that aren't wanted or don't work here.
	 */
	skipped:string[];
}

interface Gist
{
	id:string;
	description:string;
	files:Record<string, { content?:string } | null>;
}

let state:State = {isOn: false, base: {}, time: 0, user: '', skipped: []};
let api:typeof vscode;
let bridge:Bridge;
let folder:string;
let running:Promise<void> | null = null;
let isBlocked:boolean = false;

export const getSync = ():Readonly<Pick<State, 'isOn' | 'time'>> => state;

/**
 * Keeps settings, keys and the list of extensions in a gist of the user. The one of VS Code needs servers that only theirs may use.
 */
export async function registerSync(vscodeApi:typeof vscode, appBridge:Bridge, app:AppInfo):Promise<void>
{
	api = vscodeApi;
	bridge = appBridge;
	folder = `${app.userData}/User`;
	state = {...state, ...JSON.parse(await read('sync.json') ?? '{}')};

	let timer:ReturnType<typeof setTimeout> | undefined;
	const later = ():void =>
	{
		clearTimeout(timer);
		if (state.isOn && getAccount())
			timer = setTimeout(() => sync(false), DELAY);
	};
	api.workspace.onDidChangeConfiguration(later);
	api.extensions.onDidChange(later);
	onAccountChange(later);
	later();
}

export async function setSync(isOn:boolean):Promise<void>
{
	if (isOn)
	{
		const account:Account | null = getAccount() ?? await signIn(api, bridge, ['gist']);
		if (!account)
			return;

		const answer:string | undefined = await api.window.showInformationMessage('Turn on Settings Sync?', {modal: true, detail: `Your settings, keys and the list of your extensions are saved in a secret gist of ${account.name}. It isn't listed anywhere, but everyone with its address could read it, so don't put passwords in settings.`}, 'Turn On');
		if (!answer)
			return;
	}

	state.isOn = isOn;
	await saveState();
	if (isOn)
		await sync(true);
}

/**
 * @param isAsked Whether the user started it, and wants to know about problems.
 */
export async function sync(isAsked:boolean):Promise<void>
{
	if (isBlocked && !isAsked)
		return;

	running ??= run().then(() =>
	{
		isBlocked = false;
	}, (error) =>
	{
		// It would ask or fail again after every change
		isBlocked = true;
		api.window.showWarningMessage(`Settings Sync: ${(error as Error).message}`);
	}).finally(() => running = null);
	await running;
}

async function run():Promise<void>
{
	const account:Account | null = getAccount();
	if (!account)
		throw new Error('Sign in to GitHub first.');
	if (state.user !== account.name)
		state = {...state, user: account.name, base: {}, skipped: []};

	const gist:Gist | null = await findGist(account);
	const remote = (name:string):string | null => gist?.files[name]?.content ?? null;
	const changed:Record<string, { content:string }> = {};
	const base:Record<string, string> = {};
	let choice:string | undefined;
	for (const name of FILES)
	{
		const [here, there]:[string | null, string | null] = [await read(name), remote(name)];
		let action = compare(here, there, state.base[name] ?? null);
		if (action === 'ask')
		{
			choice ??= await api.window.showInformationMessage('Your settings are different on GitHub', {modal: true, detail: 'They were changed here and on another device. Which ones should be used?'}, 'This Device', 'GitHub');
			if (!choice)
				throw new Error('Paused until you sync again, nothing was changed.');

			action = choice === 'GitHub' ? 'download' : 'upload';
		}

		if (action === 'upload')
			changed[name] = {content: here!};
		else if (action === 'download')
			await write(name, there!);
		const content:string | null = action === 'upload' ? here : there;
		if (content !== null)
			base[name] = content;
	}

	const store:IExtensionsWorkbenchService = await getService(IExtensionsWorkbenchService);
	const getInstalled = ():string[] => store.local.filter(({isBuiltin}) => !isBuiltin).map(({identifier}) => identifier.id.toLowerCase());
	await store.queryLocal();
	const known:string[] = JSON.parse(state.base[EXTENSIONS] ?? '[]');
	const there:string[] = JSON.parse(remote(EXTENSIONS) ?? '[]');
	const all:string[] = mergeLists(getInstalled(), there, known);
	const list:string = JSON.stringify(all, null, '\t');
	if (list !== remote(EXTENSIONS))
		changed[EXTENSIONS] = {content: list};

	if (Object.keys(changed).length > 0)
		await saveGist(account, gist, changed);
	const missing:string[] = all.filter((id) => !getInstalled().includes(id) && !known.includes(id) && !state.skipped.includes(id));
	await installMissing(store, missing);
	const skipped:string[] = [...state.skipped, ...missing.filter((id) => !getInstalled().includes(id))];
	for (const extension of store.local.filter(({isBuiltin, identifier}) => !isBuiltin && !all.includes(identifier.id.toLowerCase())))
		await store.uninstall(extension);

	// Not the ones that couldn't be installed here, or they would count as removed the next time
	base[EXTENSIONS] = JSON.stringify(getInstalled());
	state = {...state, base, skipped, time: Date.now()};
	await saveState();
}

/**
 * Asks, because it's code from the internet.
 */
async function installMissing(store:IExtensionsWorkbenchService, ids:string[]):Promise<void>
{
	if (ids.length === 0)
		return;

	const answer:string | undefined = await api.window.showInformationMessage(`Install ${ids.length} extension${ids.length === 1 ? '' : 's'} from your other devices?`, {modal: true, detail: ids.join('\n')}, 'Install');
	if (!answer)
		return;

	const failed:string[] = [];
	for (const id of ids)
	{
		try
		{
			const extension:IExtension = (await store.getExtensions([{id}], CancellationToken.None))[0]!;
			await store.install(extension);
		}
		catch
		{
			failed.push(id);
		}
	}
	if (failed.length > 0)
		api.window.showWarningMessage(`Settings Sync: these can't be used on this device: ${failed.join(', ')}`);
}

async function findGist(account:Account):Promise<Gist | null>
{
	for (let page:number = 1; ; page++)
	{
		const gists:Gist[] = await ask(account, 'GET', `gists?per_page=100&page=${page}`);
		const found:Gist | undefined = gists.find(({description, files}) => description === DESCRIPTION && EXTENSIONS in files);
		if (found)
			return await ask(account, 'GET', `gists/${found.id}`);
		if (gists.length < 100)
			return null;
	}
}

async function saveGist(account:Account, gist:Gist | null, files:object):Promise<void>
{
	if (gist)
		await ask(account, 'PATCH', `gists/${gist.id}`, {files});
	else
		await ask(account, 'POST', 'gists', {description: DESCRIPTION, public: false, files});
}

async function ask<T>({token}:Account, method:string, path:string, body?:object):Promise<T>
{
	const response:Response = await fetch(`https://api.github.com/${path}`, {method, cache: 'no-store', headers: {Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json'}, ...(body ? {body: JSON.stringify(body)} : {})}).catch(() =>
	{
		throw new Error('GitHub could not be reached.');
	});
	if (response.status === 401)
		throw new Error('GitHub doesn\'t accept your token anymore, sign in again.');
	if (response.status === 403 || response.status === 404)
		throw new Error('Your token isn\'t allowed to use gists, or GitHub has had too many requests.');
	if (!response.ok)
		throw new Error(`GitHub answered with ${response.status}.`);

	return await response.json();
}

async function read(name:string):Promise<string | null>
{
	const content:Uint8Array | null = await bridge.request('fs.readFile', {path: `${folder}/${name}`}).catch((error) =>
	{
		// Others would look like there are no settings, and replace the ones on GitHub
		if (error.code === 'NotFound')
			return null;

		throw error;
	});
	const text:string | null = content && new TextDecoder().decode(content);

	// GitHub doesn't take empty files
	return text?.trim() ? text : null;
}

/**
 * Through the editor, so it uses them right away.
 */
async function write(name:string, content:string):Promise<void>
{
	await api.workspace.fs.writeFile(api.Uri.from({scheme: 'vscode-userdata', path: `/User/${name}`}), new TextEncoder().encode(content));
}

async function saveState():Promise<void>
{
	await bridge.request('fs.writeFile', {path: `${folder}/sync.json`, create: true, overwrite: true}, new TextEncoder().encode(JSON.stringify(state)));
}
