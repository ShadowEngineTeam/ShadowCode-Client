import { initialize } from '@codingame/monaco-vscode-api';
import { ColorScheme } from '@codingame/monaco-vscode-api/vscode/vs/platform/theme/common/theme';
import { registerCustomProvider } from '@codingame/monaco-vscode-files-service-override';
import '@codingame/monaco-vscode-json-default-extension';
import '@codingame/monaco-vscode-lua-default-extension';
import '@codingame/monaco-vscode-theme-defaults-default-extension';
import '@codingame/monaco-vscode-theme-seti-default-extension';
// Only what views say while they're empty, not the tutorials
import '@codingame/monaco-vscode-welcome-service-override/vscode/vs/workbench/contrib/welcomeViews/common/viewsWelcome.contribution';
import 'vscode/localExtensionHost';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { createSecretStorage } from '../github/secrets';
import { DiskProvider } from '../files/diskProvider';
import { registerImageViewer } from '../files/imageViewer';
import { followOutsideChanges } from '../files/outsideChanges';
import { toFileUri } from '../files/paths';
import { isPhone } from '../mobile/app';
import { phoneSettings } from '../mobile/settings';
import { defaultSettings, extensionsGallery } from './defaults';
import { prepareExtensionFiles } from './extensionFiles';
import { prepareNodeExtensions } from '../node/extensions';
import { askForTrust, registerGit } from './git';
import { completeMenus } from './menus';
import { createServices } from './services';
import './watermark.css';
import { registerUnpacked } from './vsix';
import { registerWorkers } from './workers';
import { isWeb, saveModWorkspace, setMod } from '../web/web';

export async function openWorkbench(container:HTMLElement, bridge:Bridge, app:AppInfo):Promise<void>
{
	registerWorkers();
	if (!isWeb)
		await prepareExtensionFiles();

	const disk:DiskProvider = new DiskProvider(bridge, app);
	registerCustomProvider('file', disk);
	registerCustomProvider('vscode-userdata', new DiskProvider(bridge, app, app.userData));

	const mod:string | null = isWeb && app.hasFolder ? await saveModWorkspace(bridge, app) : null;
	await registerUnpacked(bridge, app);
	prepareNodeExtensions(bridge, app);
	if (app.hasFolder && !app.isDocuments || !isPhone)
		await registerGit();
	await initialize(await createServices(bridge, app), container, {
		configurationDefaults: isPhone ? {...defaultSettings, ...phoneSettings} : defaultSettings,
		productConfiguration: {nameShort: 'Shadow Code', nameLong: 'Shadow Code', extensionsGallery},
		// Until the chosen one was loaded, or it would be a bright one for a moment
		initialColorTheme: {themeType: ColorScheme.DARK},
		secretStorageProvider: createSecretStorage(bridge, app),
		workspaceProvider: {
			trusted: true,
			// Phones have their own start screen on top of an empty one
			workspace: mod ? {workspaceUri: toFileUri(mod)} : app.hasFolder || isPhone ? {folderUri: toFileUri(app.root)} : undefined,
			// Each window has one folder, so only closing it is possible
			async open(workspace)
			{
				if (workspace || isPhone || !app.hasFolder)
					return false;

				if (isWeb)
					setMod('');
				else
					await bridge.request('project.close');
				location.reload();

				return true;
			}
		}
	});

	await completeMenus();
	await askForTrust();
	registerImageViewer();
	followOutsideChanges(bridge, disk);
}
