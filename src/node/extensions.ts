import { getService, IExtensionGalleryService, INotificationService } from '@codingame/monaco-vscode-api';
import type { IGalleryExtension, ILocalExtension } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensionManagement/common/extensionManagement';
import { IWorkbenchExtensionManagementService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/extensionManagement/common/extensionManagement.service';
import type { IExtensionManifest } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensions/common/extensions';
import { ExtensionManifestPropertiesService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/extensions/common/extensionManifestPropertiesService';
import { ExtensionsProposedApi } from '@codingame/monaco-vscode-extensions-service-override/vscode/vs/workbench/services/extensions/common/extensionsProposedApi';
import type { Bridge } from '../bridge/bridge';
import { toRequestUrl } from '../bridge/pageSocket';
import type { AppInfo } from '../bridge/protocol';
import { isPhone } from '../mobile/app';
import { isWeb } from '../web/web';
import { CHANNEL, type NodeMessage } from './channel';

const WEB_TAG:string = '__web_extension';

interface RawExtension
{
	tags?:string[];
	versions:{ targetPlatform?:string }[];
}

/**
 * Extensions made for Node get a part of it, see modules.ts. Has to be done before the editor starts them.
 */
export function prepareNodeExtensions(bridge:Bridge, app:AppInfo):void
{
	answerWorker(bridge, app);

	// Microsoft has a list of who can use new things before everyone else, GitHub Pull Requests is on it
	ExtensionsProposedApi.prototype.updateEnabledApiProposals = () => {};

	const properties:ExtensionManifestPropertiesService = ExtensionManifestPropertiesService.prototype;
	const {canExecuteOnWeb, getExtensionKind}:ExtensionManifestPropertiesService = properties;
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
export async function allowNodeExtensions(install:(extension:IGalleryExtension, address:string)=>Promise<ILocalExtension>):Promise<void>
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
	// What was read from the service itself can't be replaced anymore
	const {installFromGallery}:IWorkbenchExtensionManagementService = Object.getPrototypeOf(management);
	management.installFromGallery = async (extension, ...rest) =>
	{
		const address:string = `https://open-vsx.org/vscode/unpkg/${extension.publisher}/${extension.name}/${extension.version}/extension`;
		const manifest:IExtensionManifest | null = await fetch(`${address}/package.json`).then((response) => response.ok ? response.json() : null, () => null);

		return manifest && isForNode(manifest) ? await install(extension, address) : await installFromGallery.call(management, extension, ...rest);
	};
}

const isForNode = ({main, browser}:IExtensionManifest):boolean => main !== undefined && browser === undefined;

/**
 * Not the ones with programs for one system in them.
 */
function allow(extension:RawExtension):void
{
	const isForAll:boolean = extension.versions.some(({targetPlatform}) => !targetPlatform || targetPlatform === 'universal' || targetPlatform === 'undefined');
	if (isForAll && !extension.tags?.includes(WEB_TAG))
		extension.tags = [...extension.tags ?? [], WEB_TAG];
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
				const environment:Record<string, string> | null = isPhone || isWeb ? null : await bridge.request('program.environment');
				channel.postMessage({type: 'options', options: {
					requestUrl: toRequestUrl(bridge.url),
					platform: app.platform,
					root: app.root,
					userData: app.userData,
					environment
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
			case 'notice':
				showNotice(data.extension, data.text);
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

const shown:Set<string> = new Set();

/**
 * Only once, most of them try again and again.
 */
async function showNotice(extension:string, text:string):Promise<void>
{
	// One about programs is enough, some try a lot of them
	const kind:string = extension + text.replace(/"[^"]*"/, '');
	if (shown.has(kind))
		return;

	shown.add(kind);
	(await getService(INotificationService)).warn(`${extension}: ${text}`);
}
