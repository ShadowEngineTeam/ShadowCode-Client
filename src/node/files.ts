import type { SyncRequest } from '../bridge/syncRequest';
import type { NodeOptions } from './channel';
import type { ExtensionFiles } from './fileSystem';
import type { ProgramSettings } from './programs';

type Extension = ProgramSettings['extension'];
type Entry = { name:string; isFolder:boolean };

/**
 * All of the files, saved once the needed ones are on the disk.
 */
const INDEX:string = 'files.json';

/**
 * What code can need while it runs. Pictures and such are only downloaded when it asks for them.
 */
const NEEDED:RegExp = /\.(c?js|json|node|wasm|sh|mp3|wav|ogg|oga|opus|m4a|aac|flac)$/i;
const DOWNLOADS:number = 12;

const getParent = ({name}:Extension, {userData}:NodeOptions):string => `${userData}/User/storeExtensions/${name}`;
const getAddress = (address:string, path:string):string => address + path.split('/').map(encodeURIComponent).join('/');

/**
 * Extensions from the store only have an address. Node expects files to be there right away, and one by one that's far too slow, so they are downloaded before it runs.
 */
export async function downloadExtension(extension:Extension, options:NodeOptions, request:SyncRequest):Promise<void>
{
	const parent:string = getParent(extension, options);
	const target:string = `${parent}/${extension.version}`;
	if (isInstalled(extension) || attempt(() => request('fs.stat', {path: `${target}/${INDEX}`})))
		return;

	// Older versions, or only a part of this one
	attempt(() => request('fs.delete', {path: parent, recursive: true, useTrash: false}));

	const found:string[] = [];
	let folders:string[] = [''];
	while (folders.length > 0)
	{
		const lists:string[][] = [];
		await forEach(folders, async (folder) =>
		{
			const names:string[] = await get(getAddress(extension.address, `${folder}/`)).then((response) => response.json());
			lists.push(names.map((name) => `${folder}/${decodeURIComponent(/([^/]+\/?)$/.exec(name)![1]!)}`));
		});
		const paths:string[] = lists.flat();
		folders = paths.filter((path) => path.endsWith('/')).map((path) => path.slice(0, -1));
		found.push(...paths.filter((path) => !path.endsWith('/')));
	}

	await forEach(found.filter((path) => NEEDED.test(path)), async (path) =>
	{
		const content:Uint8Array = new Uint8Array(await (await get(getAddress(extension.address, path))).arrayBuffer());
		write(request, target + path, content);
	});
	write(request, `${target}/${INDEX}`, new TextEncoder().encode(JSON.stringify(found)));
}

function write(request:SyncRequest, path:string, content:Uint8Array):void
{
	request('fs.createFolder', {path: path.slice(0, path.lastIndexOf('/'))});
	request('fs.writeFile', {path, create: true, overwrite: true}, content);
}

async function get(address:string):Promise<Response>
{
	const response:Response = await fetch(address);
	if (!response.ok)
		throw new Error(`${address} could not be downloaded (${response.status})`);

	return response;
}

async function forEach<T>(entries:T[], run:(entry:T)=>Promise<void>):Promise<void>
{
	const waiting:T[] = [...entries];
	await Promise.all(Array.from({length: DOWNLOADS}, async () =>
	{
		while (waiting.length > 0)
			await run(waiting.shift()!);
	}));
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

/**
 * From a .vsix file, these are on the disk already.
 */
function isInstalled({location}:Extension):boolean
{
	return location.startsWith('extension-file:');
}

export function createFiles(extension:Extension, options:NodeOptions, request:SyncRequest):ExtensionFiles
{
	const path:string = decodeURIComponent(new URL(extension.location).pathname).replace(/\/$/, '');
	const read = (name:string):Uint8Array | null => attempt(() => request('fs.readFile', {path: name}));
	if (isInstalled(extension))
	{
		const toDisk = (name:string):string => `${options.userData}/User/extensions${name}`;

		return {
			path,
			read: (name) => read(toDisk(name)),
			list: (name) => attempt(() => request('fs.readDir', {path: toDisk(name)}).map((entry) => ({name: entry.name, isFolder: entry.type === 'directory'})))
		};
	}

	const folder:string = `${getParent(extension, options)}/${extension.version}`;
	const all:Set<string> = new Set(JSON.parse(new TextDecoder().decode(request('fs.readFile', {path: `${folder}/${INDEX}`}))));

	return {
		path,
		read(name)
		{
			const own:string = name.slice(path.length);

			return !all.has(own) ? null : NEEDED.test(own) ? read(folder + own) : download(getAddress(extension.address, own));
		},
		list(name)
		{
			const start:string = `${name.slice(path.length)}/`;
			const entries:Map<string, Entry> = new Map();
			for (const file of all)
			{
				if (!file.startsWith(start))
					continue;

				const [entry, ...rest]:string[] = file.slice(start.length).split('/');
				entries.set(entry!, {name: entry!, isFolder: rest.length > 0});
			}

			return entries.size > 0 ? [...entries.values()] : null;
		}
	};
}

function download(address:string):Uint8Array | null
{
	const http:XMLHttpRequest = new XMLHttpRequest();
	http.open('GET', address, false);
	http.responseType = 'arraybuffer';
	attempt(() => http.send());

	return http.status === 200 ? new Uint8Array(http.response) : null;
}
