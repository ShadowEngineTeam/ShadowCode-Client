import { ExtensionHostKind, registerExtension, type RegisterLocalProcessExtensionResult } from '@codingame/monaco-vscode-api/extensions';
import { getService, IStorageService } from '@codingame/monaco-vscode-api';
import { WillSaveStateReason } from '@codingame/monaco-vscode-api/vscode/vs/platform/storage/common/storage';
import type * as vscode from 'vscode';
import { Bridge } from './bridge/bridge';
import { type AppInfo, PROTOCOL_VERSION, VERSION } from './bridge/protocol';
import { registerBuild } from './haxe/build';
import { connectDocuments } from './mobile/documents';
import { registerEngine } from './scripts/engine';
import { registerScripts } from './scripts/scripts';
import { registerGameOutput } from './haxe/gameOutput';
import { registerAccount } from './github/account';
import { registerGitHubCommands } from './github/commands';
import { registerSync } from './github/sync';
import * as haxe from './haxe/language';
import { isPhone, stayOpen } from './mobile/app';
import { registerAddFiles } from './files/addFiles';
import { useSystemDialogs } from './files/dialogs';
import { fail, hideStartup, ignoreCancellations, watchStartup } from './startup/startupScreen';
import { askBeforeClosing } from './window/closePrompt';
import { moveWindowControls } from './window/titleBar';
import { showConnectionStatus } from './workbench/connectionStatus';
import { registerVsix } from './workbench/vsix';
import { openWorkbench } from './workbench/workbench';
import { isWeb, prepareWeb } from './web/web';
import { createPageUrl } from './bridge/pageSocket';

/**
 * The app puts the port and token after the # of the address.
 */
function createBridge():Bridge
{
	const params:URLSearchParams = new URLSearchParams(location.hash.slice(1));
	const port:string | null = params.get('port');
	const token:string | null = params.get('token');

	if (!port || !token)
		throw new Error('The address is incomplete. Open the editor from Shadow Code, or use the address it prints.');

	return new Bridge(`ws://127.0.0.1:${port}/bridge?token=${token}`);
}

/**
 * Without an app, all of it is in the page.
 */
async function createWebBridge():Promise<Bridge>
{
	if (!await prepareWeb())
		return await new Promise(() => {});

	return new Bridge(createPageUrl(await (await import('./web/host')).startProgram()));
}

async function main(bridge:Bridge):Promise<void>
{
	if (isPhone)
		stayOpen(async () => (await getService(IStorageService)).flush(WillSaveStateReason.SHUTDOWN));

	bridge.connect();

	const info:AppInfo = await bridge.request('app.info');
	if (info.protocol !== PROTOCOL_VERSION)
		throw new Error(`The app uses protocol ${info.protocol}, but the editor needs ${PROTOCOL_VERSION}. Rebuild both.`);

	const app:AppInfo = connectDocuments(bridge, info);

	const extension:RegisterLocalProcessExtensionResult = registerExtension({
		name: 'shadow-code',
		publisher: 'shadow-engine',
		version: VERSION,
		engines: {vscode: '*'},
		contributes: haxe.contributes
	}, ExtensionHostKind.LocalProcess);

	for (const [path, url] of Object.entries(haxe.files))
		extension.registerFileUrl(path, url);

	const workbench:Promise<void> = openWorkbench(document.getElementById('workbench')!, bridge, app);
	if (isPhone)
	{
		// Doesn't wait for the extensions, commands wait until they are there
		await Promise.all([workbench, import('./mobile/phoneLayout').then(({createPhoneLayout}) => createPhoneLayout(app, bridge)).then(hideStartup)]);
	}
	else
	{
		await workbench;
		moveWindowControls();
		hideStartup();
	}
	if (app.platform === 'Windows')
		await askBeforeClosing(bridge);

	const api:typeof vscode = await extension.getApi();
	showConnectionStatus(api, bridge);
	await extension.setAsDefaultApi();
	registerBuild(api, bridge, app);
	registerScripts(api, bridge, app);
	registerEngine(api, bridge);
	if (isPhone)
		(await import('./mobile/phoneLayout')).followProject(api);
	if (isPhone || isWeb)
		(await import('./mobile/projects')).registerProjects(api, bridge, app);
	registerGameOutput(api, bridge);
	registerAddFiles(api, app);
	await useSystemDialogs(bridge);
	await registerVsix(api, bridge, app);
	await registerAccount(api, bridge);
	await registerSync(api, bridge, app);
	registerGitHubCommands(api, bridge);

	if (!app.hasFolder || app.isDocuments)
		return;

	// Loaded after everything else, so the editor doesn't wait for it
	const {startLanguageClient} = await import('./haxe/languageClient');
	startLanguageClient(api, bridge, app).catch((error) => api.window.showErrorMessage(`The Haxe language server could not start: ${error.message}`));
}

ignoreCancellations();
if (isWeb)
	// Its download can take longer than starting does
	createWebBridge().then(start, fail);
else
	start();

function start(web?:Bridge):void
{
	const startupDone:()=>void = watchStartup();
	(async () => await main(web ?? createBridge()))().then(startupDone, fail);
}
