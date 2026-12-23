import { initialize } from '@codingame/monaco-vscode-api';
import { registerCustomProvider } from '@codingame/monaco-vscode-files-service-override';
import '@codingame/monaco-vscode-json-default-extension';
import '@codingame/monaco-vscode-theme-defaults-default-extension';
import '@codingame/monaco-vscode-theme-seti-default-extension';
import 'vscode/localExtensionHost';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { DiskProvider } from '../files/diskProvider';
import { registerImageViewer } from '../files/imageViewer';
import { followOutsideChanges } from '../files/outsideChanges';
import { toFileUri } from '../files/paths';
import { defaultSettings } from './defaults';
import { createServices } from './services';
import { registerWorkers } from './workers';

export async function openWorkbench(container:HTMLElement, bridge:Bridge, app:AppInfo):Promise<void>
{
	registerWorkers();

	const disk:DiskProvider = new DiskProvider(bridge, app);
	registerCustomProvider('file', disk);
	registerCustomProvider('vscode-userdata', new DiskProvider(bridge, app, app.userData));

	await initialize(createServices(), container, {
		configurationDefaults: defaultSettings,
		workspaceProvider: {
			trusted: true,
			workspace: {folderUri: toFileUri(app.root)},
			// Each window belongs to one mod
			open: async () => false
		}
	});

	registerImageViewer();
	followOutsideChanges(bridge, disk);
}
