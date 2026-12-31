import type { SyncRequest } from '../bridge/syncRequest';
import type { NodeOptions } from './channel';
import type { ExtensionFiles } from './fileSystem';

/**
 * Installed files are on the disk, the ones from the store only have an address.
 */
export function createFiles({location, address}:{ location:string; address:string }, {userData}:NodeOptions, request:SyncRequest):ExtensionFiles
{
	const url:URL = new URL(location);
	const path:string = decodeURIComponent(url.pathname).replace(/\/$/, '');
	const known:Map<string, Uint8Array | null> = new Map();

	function download(name:string):Uint8Array | null
	{
		const http:XMLHttpRequest = new XMLHttpRequest();
		http.open('GET', address + name.slice(path.length).split('/').map(encodeURIComponent).join('/'), false);
		http.responseType = 'arraybuffer';
		try
		{
			http.send();
		}
		catch
		{
			return null;
		}

		return http.status === 200 ? new Uint8Array(http.response) : null;
	}

	const isInstalled:boolean = url.protocol === 'extension-file:';
	const toDisk = (name:string):string => `${userData}/User/extensions${name}`;
	const attempt = <T>(run:()=>T):T | null =>
	{
		try
		{
			return run();
		}
		catch
		{
			return null;
		}
	};

	return {
		path,
		read(name)
		{
			let content:Uint8Array | null | undefined = known.get(name);
			if (content === undefined)
			{
				content = isInstalled ? attempt(() => request('fs.readFile', {path: toDisk(name)})) : download(name);
				known.set(name, content);
			}

			return content;
		},
		list(name)
		{
			if (isInstalled)
				return attempt(() => request('fs.readDir', {path: toDisk(name)}).map((entry) => ({name: entry.name, isFolder: entry.type === 'directory'})));

			const content:Uint8Array | null = download(`${name}/`);

			return content && attempt(() => (JSON.parse(new TextDecoder().decode(content)) as string[]).map((entry) => ({name: entry.replace(/\/$/, '').split('/').pop()!, isFolder: entry.endsWith('/')})));
		}
	};
}
