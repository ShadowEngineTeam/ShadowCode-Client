import { getService, IDialogService, IExtensionService } from '@codingame/monaco-vscode-api';
import { CustomSchemas, registerExtensionFile, RegisteredUriFile } from '@codingame/monaco-vscode-files-service-override';
import { DisposableStore } from '@codingame/monaco-vscode-api/vscode/vs/base/common/lifecycle';
import { FileAccess } from '@codingame/monaco-vscode-api/vscode/vs/base/common/network';
import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import { MenuId, MenuRegistry } from '@codingame/monaco-vscode-api/vscode/vs/platform/actions/common/actions';
import { ContextKeyExpr } from '@codingame/monaco-vscode-api/vscode/vs/platform/contextkey/common/contextkey';
import type { IExtension } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensions/common/extensions';
import type { IGalleryExtension, ILocalExtension } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensionManagement/common/extensionManagement';
import { IWorkbenchExtensionManagementService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/extensionManagement/common/extensionManagement.service';
import { type IMarkdownString, MarkdownString } from '@codingame/monaco-vscode-api/vscode/vs/base/common/htmlContent';
import { IAllowedExtensionsService } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensionManagement/common/extensionManagement.service';
import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo, UnpackedExtension } from '../bridge/protocol';
import { isPhone, showDone } from '../mobile/app';
import { allowNodeExtensions } from '../node/extensions';
import { downloadExtension } from '../node/files';
import { getFileUrl, isWeb } from '../web/web';
import { isIncluded } from './defaults';

const START_TIME:number = 3000;
export const PROGRAM_REASON:string = 'It comes with its own programs, which Shadow Code can\'t run.';
const INCLUDED_REASON:string = 'Shadow Code has what it needs for Haxe already.';

const registered:Map<string, DisposableStore> = new Map();

function getLocation(name:string):URI
{
	return URI.from({scheme: CustomSchemas.extensionFile, authority: 'installed', path: `/${name}`});
}

let getAddress = (file:string):string => new URL(`/extensions/${file.split('/').map(encodeURIComponent).join('/')}`, location.href).href;

/**
 * The address of the app is a new one on every start, so the editor remembers extensions by a location that stays the same.
 */
function register({name, files}:UnpackedExtension):void
{
	registered.get(name)?.dispose();
	const store:DisposableStore = new DisposableStore();
	registered.set(name, store);
	for (const file of files)
	{
		const uri:URI = URI.joinPath(getLocation(name), file);
		const address:string = getAddress(`${name}/${file}`);
		store.add(FileAccess.registerStaticBrowserUri(uri, URI.parse(address)));
		store.add(registerExtensionFile(new RegisteredUriFile(uri, address)));
	}
}

/**
 * Has to be done before the editor looks for its extensions.
 */
export async function registerUnpacked(bridge:Bridge, app:AppInfo):Promise<void>
{
	if (isWeb)
		getAddress = (file) => getFileUrl(bridge.url, `${app.userData}/User/extensions/${file}`);
	(await bridge.request('extensions.list')).forEach(register);
}

/**
 * There's a setting for this, but with that one the editor doesn't ask about any publisher anymore.
 */
async function blockIncluded():Promise<void>
{
	const allowed:IAllowedExtensionsService = await getService(IAllowedExtensionsService);
	type Extension = IGalleryExtension | IExtension | { id:string };
	const isAllowed = allowed.isAllowed.bind(allowed) as (extension:Extension) => true | IMarkdownString;
	allowed.isAllowed = (extension:Extension):true | IMarkdownString =>
	{
		const id:string = 'identifier' in extension ? extension.identifier.id : extension.id;

		return isIncluded(id) ? new MarkdownString(INCLUDED_REASON) : isAllowed(extension);
	};
}

/**
 * Like VS Code does after installing one from the store.
 */
export async function chooseTheme(api:typeof vscode, {identifier, manifest}:ILocalExtension):Promise<void>
{
	const command:string | undefined = manifest.contributes?.themes ? 'workbench.action.selectTheme' : manifest.contributes?.iconThemes ? 'workbench.action.selectIconTheme' : undefined;
	if (!command)
		return;

	// Its themes aren't in the list before it started
	const running:IExtensionService = await getService(IExtensionService);
	const end:number = performance.now() + START_TIME;
	while (!await running.getExtension(identifier.id) && performance.now() < end)
		await new Promise((resolve) => setTimeout(resolve, 50));

	await api.commands.executeCommand(command);
}

/**
 * Installing extensions that aren't in the store from a .vsix file.
 */
export async function registerVsix(api:typeof vscode, bridge:Bridge, app:AppInfo):Promise<void>
{
	await blockIncluded();
	const extensions:IWorkbenchExtensionManagementService = await getService(IWorkbenchExtensionManagementService);

	const input:HTMLInputElement = document.createElement('input');
	input.type = 'file';
	// Android doesn't know the type, and wouldn't let them be selected
	if (!isPhone)
		input.accept = '.vsix';
	input.addEventListener('change', async () =>
	{
		const file:File | undefined = input.files?.[0];
		input.value = '';
		if (!file)
			return;

		try
		{
			await install(file);
		}
		catch (error)
		{
			api.window.showErrorMessage(`${file.name} could not be installed: ${(error as Error).message}`);
		}
	});

	async function install(file:File):Promise<void>
	{
		const {confirmed} = await (await getService(IDialogService)).confirm({message: `Install ${file.name}?`, detail: 'Extensions can read and change the open mod. Only install ones that you trust.', primaryButton: 'Install'});
		if (!confirmed)
			return;

		const unpacked:UnpackedExtension = await bridge.request('extensions.unpack', {}, new Uint8Array(await file.arrayBuffer()));
		if (isIncluded(unpacked.name.replace(/-\d.*$/, '')))
		{
			await remove(unpacked.name);
			throw new Error(INCLUDED_REASON);
		}

		register(unpacked);
		let extension:ILocalExtension;
		try
		{
			extension = await extensions.installFromLocation(getLocation(unpacked.name));
		}
		catch (error)
		{
			await remove(unpacked.name);
			throw (error as Error).message.includes('not a web extension') ? new Error(PROGRAM_REASON) : error;
		}

		showDone(api, `${extension.manifest.displayName ?? extension.manifest.name} was installed`);
		await chooseTheme(api, extension);
	}

	async function remove(name:string):Promise<void>
	{
		registered.get(name)?.dispose();
		registered.delete(name);
		await bridge.request('fs.delete', {path: `${app.userData}/User/extensions/${name}`, recursive: true, useTrash: false});
	}

	extensions.onDidUninstallExtension(async ({identifier, error}) =>
	{
		if (error)
			return;

		for (const name of [...registered.keys()])
			if (name.startsWith(`${identifier.id.toLowerCase()}-`))
				await remove(name);
	});

	await allowNodeExtensions(async ({publisher, name, version, identifier}, address) =>
	{
		const old:string[] = [...registered.keys()].filter((key) => key.startsWith(`${identifier.id.toLowerCase()}-`));
		const downloaded:UnpackedExtension = await downloadExtension(bridge, app.userData, address, `${publisher}.${name}-${version}`.toLowerCase());
		register(downloaded);
		const extension:ILocalExtension = await extensions.installFromLocation(getLocation(downloaded.name));
		for (const key of old)
			if (key !== downloaded.name)
				await remove(key);

		return extension;
	});

	api.commands.registerCommand('shadowCode.installVsix', () => input.click());
	MenuRegistry.appendMenuItem(MenuId.ViewContainerTitle, {
		command: {id: 'shadowCode.installVsix', title: 'Install From File (.vsix)...'},
		when: ContextKeyExpr.equals('viewContainer', 'workbench.view.extensions'),
		group: '3_install'
	});
}
