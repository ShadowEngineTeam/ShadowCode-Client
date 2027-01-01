import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';

/**
 * Without an app around it, the page has all of Shadow Code itself. It's next to the web version of the game, and uses the same files.
 */
export const isWeb:boolean = import.meta.env.MODE === 'web';

/**
 * Where the game keeps its files.
 */
export const ROOT:string = '/home/web_user';

/**
 * Where the program has it, see webMountStorage in native/web/Web.cpp.
 */
export function getWebRoot():string
{
	return window.Module?.limeOPFS ? `/persist${ROOT}` : ROOT;
}

const MOD:string = 'mod';

/**
 * The one that's open, empty when there is none.
 */
export function getMod():string
{
	const mod:string = new URLSearchParams(location.search).get(MOD) ?? '';

	// It becomes a folder
	return /[\\/]|^\.*$/.test(mod) ? '' : mod;
}

/**
 * Shows the folder of the mod with its code. No other program can open it in a browser.
 *
 * @return The file that lists both, null when the mod has no folder yet.
 */
export async function saveModWorkspace(bridge:Bridge, app:AppInfo):Promise<string | null>
{
	const folder:string = `${getWebRoot()}/mods/${getMod()}`;
	const exists:boolean = await bridge.request('fs.stat', {path: folder}).then(({type}) => type === 'directory', () => false);
	if (!exists)
		return null;

	const path:string = `${app.root}/.shadowcode/${getMod()}.code-workspace`;
	const folders:{ name:string; path:string }[] = [{name: getMod(), path: folder}, {name: `${getMod()} (code)`, path: app.root}];
	await bridge.request('fs.writeFile', {path, create: true, overwrite: true}, new TextEncoder().encode(JSON.stringify({folders}, null, '\t')));

	return path;
}

/**
 * Opened once the page loads again.
 */
export function setMod(mod:string):void
{
	const url:URL = new URL(location.href);
	if (mod === '')
		url.searchParams.delete(MOD);
	else
		url.searchParams.set(MOD, mod);
	history.replaceState(null, '', url);
}

/**
 * Programs in the page need shared memory, and browsers only allow that with headers that not every server can send. The worker adds them, and answers for the program.
 *
 * @return False when the page loads again.
 */
export async function prepareWeb():Promise<boolean>
{
	if (!navigator.serviceWorker)
		throw new Error('This browser can not run Shadow Code. The page has to be opened over HTTPS, and not in a private window.');

	const url:string = new URL('web.js', document.baseURI).href;
	const isControlled = ():boolean => navigator.serviceWorker.controller?.scriptURL === url;
	const controlled:Promise<void> = new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => isControlled() && resolve()));
	await navigator.serviceWorker.register(url);
	if (!isControlled())
		await controlled;
	if (crossOriginIsolated)
		return true;

	if (sessionStorage.getItem('isolated'))
		throw new Error('This browser can not run Shadow Code, it does not let the page share memory.');
	sessionStorage.setItem('isolated', 'tried');
	location.reload();

	return false;
}

/**
 * The files of installed extensions are in the storage of the program.
 *
 * @param url Of the bridge.
 */
export function getFileUrl(url:string, path:string):string
{
	return `${url.replace('/bridge?', '/bridge/file?')}&path=${encodeURIComponent(path)}`;
}
