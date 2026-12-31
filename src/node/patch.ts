import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import { ExtHostExtensionService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/api/worker/extHostExtensionService';
import { createSyncRequest, type SyncRequest } from '../bridge/syncRequest';
import { CHANNEL, type NodeMessage, type NodeOptions } from './channel';
import type { SoundPlayer } from './children';
import { createFiles, downloadExtension } from './files';
import type { ExtensionFiles } from './fileSystem';
import { createModules, type NodeModules } from './modules';
import { createLoader } from './packages';

interface Description
{
	main?:string;
	browser?:string;
	extensionLocation:URI;
	identifier:{ value:string };
	version:string;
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
	const own = {location: location.toString(true), address, name: extension.identifier.value, version: extension.version};
	await downloadExtension(own, settings, request);
	const files:ExtensionFiles = createFiles(own, settings, request);
	const node:NodeModules = createModules({
		program: {options: settings, extension: own, script: '', args: [], env: {}, folder: settings.root},
		request, files,
		sounds: player,
		notice: (text) => channel.postMessage({type: 'notice', extension: own.name, text} satisfies NodeMessage),
		log: (text) => console.log(`[${own.name}] ${text}`)
	});

	return createLoader(files, node, (name) => this._fakeModules.getModule(name, module))(module.path);
};
