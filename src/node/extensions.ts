import { getService, IExtensionGalleryService } from '@codingame/monaco-vscode-api';
import { FileAccess } from '@codingame/monaco-vscode-api/vscode/vs/base/common/network';
import { posix } from '@codingame/monaco-vscode-api/vscode/vs/base/common/path';
import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import type { IGalleryExtension } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensionManagement/common/extensionManagement';
import type { IExtensionManifest } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensions/common/extensions';
import { ExtensionManifestPropertiesService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/extensions/common/extensionManifestPropertiesService';
import { IWorkbenchExtensionManagementService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/extensionManagement/common/extensionManagement.service';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { CHANNEL, type NodeMessage } from './channel';
import { findMissing, findOwnFiles } from './support';

const WEB_TAG:string = '__web_extension';

/**
 * Bigger ones are usually in one file.
 */
const MAX_CHECKED_FILES:number = 30;

interface RawExtension
{
	tags?:string[];
	versions:{ targetPlatform?:string }[];
}

/**
 * Extensions made for Node only get a small part of it, see modules.ts. Has to be done before the editor starts them.
 */
export function prepareNodeExtensions(bridge:Bridge, app:AppInfo):void
{
	answerWorker(bridge, app);

	const properties:ExtensionManifestPropertiesService = ExtensionManifestPropertiesService.prototype;
	const {canExecuteOnWeb, getExtensionKind}:ExtensionManifestPropertiesService = properties;
	const isForNode = ({main, browser}:IExtensionManifest):boolean => main !== undefined && browser === undefined;
	properties.canExecuteOnWeb = function(manifest)
	{
		return isForNode(manifest) || canExecuteOnWeb.call(this, manifest);
	};
	properties.getExtensionKind = function(manifest)
	{
		return isForNode(manifest) ? ['web'] : getExtensionKind.call(this, manifest);
	};
}

/**
 * The store only offers the ones that say they are for the web.
 */
export async function allowNodeExtensions():Promise<void>
{
	// The store says which ones are for the web, all of the checks for that use this
	const gallery = await getService(IExtensionGalleryService) as unknown as Record<string, (...args:unknown[])=>Promise<unknown>>;
	const {queryRawGalleryExtensions, getLatestRawGalleryExtension} = gallery;
	gallery['queryRawGalleryExtensions'] = async (...args) =>
	{
		const found = await queryRawGalleryExtensions!.apply(gallery, args) as { galleryExtensions:RawExtension[] };
		found.galleryExtensions.forEach(allow);

		return found;
	};
	gallery['getLatestRawGalleryExtension'] = async (...args) =>
	{
		const found = await getLatestRawGalleryExtension!.apply(gallery, args) as RawExtension | null;
		if (found)
			allow(found);

		return found;
	};

	const management:IWorkbenchExtensionManagementService = await getService(IWorkbenchExtensionManagementService);
	const {installFromGallery}:IWorkbenchExtensionManagementService = management;
	management.installFromGallery = async (extension, ...rest) =>
	{
		await checkFromStore(extension);

		return installFromGallery.call(management, extension, ...rest);
	};
}

/**
 * Not the ones with programs for one system in them.
 */
function allow(extension:RawExtension):void
{
	const isForAll:boolean = extension.versions.some(({targetPlatform}) => !targetPlatform || targetPlatform === 'universal' || targetPlatform === 'undefined');
	if (isForAll && !extension.tags?.includes(WEB_TAG))
		extension.tags = [...extension.tags ?? [], WEB_TAG];
}

async function checkFromStore(extension:IGalleryExtension):Promise<void>
{
	const files:string = `https://open-vsx.org/vscode/unpkg/${extension.publisher}/${extension.name}/${extension.version}/extension`;
	const manifest:IExtensionManifest | null = await fetch(`${files}/package.json`).then((response) => response.ok ? response.json() : null, () => null);
	if (manifest)
		await check(manifest, (path) => readText(`${files}/${path}`));
}

/**
 * For one that was unpacked already.
 */
export async function checkInstalled(location:URI):Promise<void>
{
	const read = (path:string):Promise<string | null> => readText(FileAccess.uriToBrowserUri(URI.joinPath(location, path)).toString(true));
	const manifest:string | null = await read('package.json');
	if (manifest)
		await check(JSON.parse(manifest), read);
}

function readText(address:string):Promise<string | null>
{
	return fetch(address).then((response) => response.ok ? response.text() : null, () => null);
}

/**
 * Says before installing it what an extension needs that isn't there.
 */
async function check(manifest:IExtensionManifest, read:(path:string)=>Promise<string | null>):Promise<void>
{
	if (!manifest.main || manifest.browser)
		return;

	const missing:Set<string> = new Set();
	const waiting:string[] = [posix.normalize(manifest.main)];
	const checked:Set<string> = new Set();
	while (waiting.length > 0 && checked.size < MAX_CHECKED_FILES)
	{
		const path:string = waiting.shift()!.replace(/\.js$/, '');
		if (checked.has(path) || path.startsWith('..'))
			continue;

		checked.add(path);
		const code:string | null = await read(`${path}.js`);
		if (code === null)
			continue;

		findMissing(code).forEach((name) => missing.add(name));
		waiting.push(...findOwnFiles(code).map((name) => posix.join(posix.dirname(path), name)));
	}

	if (missing.size > 0)
		throw new Error(`${manifest.displayName ?? manifest.name} needs more of Node.js than Shadow Code has (${[...missing].join(', ')}).`);
}

/**
 * The worker with the extensions can't play sounds itself.
 */
function answerWorker(bridge:Bridge, app:AppInfo):void
{
	if (!('BroadcastChannel' in window))
		return;

	const channel:BroadcastChannel = new BroadcastChannel(CHANNEL);
	const playing:Map<string, HTMLAudioElement> = new Map();
	const end = (id:string):void =>
	{
		const audio:HTMLAudioElement | undefined = playing.get(id);
		if (!audio)
			return;

		playing.delete(id);
		audio.pause();
		URL.revokeObjectURL(audio.src);
		channel.postMessage({type: 'ended', id} satisfies NodeMessage);
	};

	channel.addEventListener('message', async ({data}:MessageEvent<NodeMessage>) =>
	{
		switch (data.type)
		{
			case 'hello':
				if (!isWaiting)
					return;

				isWaiting = false;
				channel.postMessage({type: 'options', options: {
					requestUrl: bridge.url.replace('ws:', 'http:').replace('/bridge?', '/bridge/request?'),
					platform: app.platform,
					root: app.root,
					userData: app.userData
				}} satisfies NodeMessage);
				break;
			case 'play':
				const audio:HTMLAudioElement = new Audio(URL.createObjectURL(new Blob([data.sound])));
				playing.set(data.id, audio);
				audio.addEventListener('ended', () => end(data.id));
				audio.play().catch((error) =>
				{
					console.warn('A sound could not be played', error);
					end(data.id);
				});
				break;
			case 'stop':
				end(data.id);
				break;
		}
	});
}

let isWaiting:boolean = false;

/**
 * One worker was started, and is the only one that gets an answer.
 */
export function expectWorker():void
{
	isWaiting = true;
}
