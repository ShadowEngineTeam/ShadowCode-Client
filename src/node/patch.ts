import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import { ExtHostExtensionService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/api/worker/extHostExtensionService';
import { createSyncRequest, type SyncRequest } from '../bridge/syncRequest';
import { CHANNEL, type NodeMessage, type NodeOptions } from './channel';
import { createModules, type ExtensionFiles, type NodeModules, type SoundPlayer } from './modules';
import { createLoader } from './packages';

interface Description
{
	main?:string;
	browser?:string;
	extensionLocation:URI;
	identifier:{ value:string };
}

interface Internals
{
	_mainThreadExtensionsProxy:{ $asBrowserUri(uri:URI):Promise<URI> };
	_fakeModules:{ getModule(name:string, parent:URI):unknown };
	_getEntryPoint(extension:Description):string | undefined;
	_loadCommonJSModule(extension:Description | null, module:URI, times:unknown):Promise<unknown>;
}

const channel:BroadcastChannel | null = 'BroadcastChannel' in self ? new BroadcastChannel(CHANNEL) : null;

/**
 * Asked for before any extension runs, the page only answers once.
 */
const options:Promise<NodeOptions> = new Promise((resolve) =>
{
	channel?.addEventListener('message', ({data}:MessageEvent<NodeMessage>) =>
	{
		if (data.type === 'options')
			resolve(data.options);
	});
	channel?.postMessage({type: 'hello'} satisfies NodeMessage);
});

const player:SoundPlayer = {
	play(sound, onEnd)
	{
		const id:string = crypto.randomUUID();
		const listener = ({data}:MessageEvent<NodeMessage>):void =>
		{
			if (data.type !== 'ended' || data.id !== id)
				return;

			channel!.removeEventListener('message', listener);
			onEnd();
		};
		channel!.addEventListener('message', listener);
		channel!.postMessage({type: 'play', id, sound: new Uint8Array(sound)} satisfies NodeMessage);

		return () => channel!.postMessage({type: 'stop', id} satisfies NodeMessage);
	}
};

/**
 * Installed files are on the disk, the ones from the store only have an address.
 */
function createFiles(location:URI, address:string, {userData}:NodeOptions, request:SyncRequest):ExtensionFiles
{
	const path:string = location.path.replace(/\/$/, '');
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

	const isInstalled:boolean = location.scheme === 'extension-file';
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

const service:Internals = ExtHostExtensionService.prototype as unknown as Internals;
const loadForWeb:Internals['_loadCommonJSModule'] = service._loadCommonJSModule;

service._getEntryPoint = ({browser, main}) => browser ?? main;

service._loadCommonJSModule = async function(extension, module, times)
{
	if (!extension || extension.browser || !extension.main || !channel)
		return loadForWeb.call(this, extension, module, times);

	const settings:NodeOptions = await options;
	const location:URI = URI.revive(extension.extensionLocation);
	const main:URI = module.with({path: /\.\w+$/.test(module.path) ? module.path : `${module.path}.js`});
	const mainAddress:string = URI.revive(await this._mainThreadExtensionsProxy.$asBrowserUri(main)).toString(true);
	const address:string = mainAddress.slice(0, mainAddress.length - (main.path.length - location.path.replace(/\/$/, '').length));
	const request:SyncRequest = createSyncRequest(settings.requestUrl);
	const files:ExtensionFiles = createFiles(location, address, settings, request);
	const node:NodeModules = createModules(settings, request, files, player, (message) => console.log(`[${extension.identifier.value}] ${message}`));
	const load = createLoader(files, (name) => this._fakeModules.getModule(name, module) ?? node.require(name), {
		process: node.process,
		Buffer: (node.require('buffer') as { Buffer:unknown }).Buffer,
		global: self,
		setImmediate: (node.require('timers') as { setImmediate:unknown }).setImmediate
	});

	return load(module.path);
};
