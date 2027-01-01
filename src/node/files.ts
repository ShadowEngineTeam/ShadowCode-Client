import type { Bridge } from '../bridge/bridge';
import type { UnpackedExtension } from '../bridge/protocol';
import type { SyncRequest } from '../bridge/syncRequest';
import type { NodeOptions } from './channel';
import type { ExtensionFiles } from './fileSystem';
import type { ProgramSettings } from './programs';

const DOWNLOADS:number = 12;

/**
 * Extensions from the store are normally used from there. Node ones expect their files to be on the disk, so all of them are downloaded.
 *
 * @param address Where the store has the files.
 * @param name What the folder is called.
 */
export async function downloadExtension(bridge:Bridge, userData:string, address:string, name:string):Promise<UnpackedExtension>
{
	const folder:string = `${userData}/User/extensions/${name}`;
	const files:string[] = [];
	let folders:string[] = [''];
	while (folders.length > 0)
	{
		const found:string[] = [];
		await forEach(folders, async (parent) =>
		{
			const entries:string[] = await (await get(address, parent)).json();
			found.push(...entries.map((entry) => parent + decodeURIComponent(/([^/]+\/?)$/.exec(entry)![1]!)));
		});
		if (found.some((path) => /[\\:]|(^|\/)\.\.(\/|$)/.test(path)))
			throw new Error('It has a file with an invalid path.');

		folders = found.filter((path) => path.endsWith('/'));
		files.push(...found.filter((path) => !path.endsWith('/') && !path.endsWith('.map')));
	}

	try
	{
		await forEach([...new Set(files.map((path) => path.slice(0, Math.max(0, path.lastIndexOf('/')))))], async (parent) => void await bridge.request('fs.createFolder', {path: `${folder}/${parent}`}));
		await forEach(files, async (path) =>
			void await bridge.request('fs.writeFile', {path: `${folder}/${path}`, create: true, overwrite: true}, new Uint8Array(await (await get(address, path)).arrayBuffer())));
	}
	catch (error)
	{
		await bridge.request('fs.delete', {path: folder, recursive: true, useTrash: false}).catch(() => {});
		throw error;
	}

	return {name, files};
}

async function get(address:string, path:string):Promise<Response>
{
	const response:Response = await fetch(`${address}/${path.split('/').map(encodeURIComponent).join('/')}`);
	if (!response.ok)
		throw new Error(`${path} could not be downloaded (${response.status}).`);

	return response;
}

async function forEach<T>(entries:T[], run:(entry:T)=>Promise<void>):Promise<void>
{
	const waiting:T[] = [...entries];
	const ends:PromiseSettledResult<void>[] = await Promise.allSettled(Array.from({length: DOWNLOADS}, async () =>
	{
		while (waiting.length > 0)
			await run(waiting.shift()!).catch((error) =>
			{
				waiting.length = 0;
				throw error;
			});
	}));
	// Only once nothing runs anymore, so what was written can be removed
	const failed:PromiseRejectedResult | undefined = ends.find((end) => end.status === 'rejected');
	if (failed)
		throw failed.reason;
}

/**
 * The installed files, for the worker that runs them.
 */
export function createFiles({location}:ProgramSettings['extension'], {userData, requestUrl}:NodeOptions, request:SyncRequest):ExtensionFiles
{
	const path:string = decodeURIComponent(new URL(location).pathname).replace(/\/$/, '');
	if (!location.startsWith('extension-file://installed/'))
		return {path, disk: null, read: (name) => readIncluded(name, requestUrl), list: () => null};

	const toDisk = (name:string):string => `${userData}/User/extensions${name}`;

	return {
		path,
		disk: toDisk(path),
		read: (name) => attempt(() => request('fs.readFile', {path: toDisk(name)})),
		list: (name) => attempt(() => request('fs.readDir', {path: toDisk(name)}).map((entry) => ({name: entry.name, isFolder: entry.type === 'directory'})))
	};
}

/**
 * The one for Git comes with the page, see registerGit.
 */
function readIncluded(name:string, requestUrl:string):Uint8Array | null
{
	const http:XMLHttpRequest = new XMLHttpRequest();
	http.open('GET', new URL(`..${name}`, requestUrl), false);
	http.responseType = 'arraybuffer';
	http.send();

	return http.status === 200 ? new Uint8Array(http.response) : null;
}

function attempt<T>(run:()=>T):T | null
{
	try
	{
		return run();
	}
	catch
	{
		return null;
	}
}
