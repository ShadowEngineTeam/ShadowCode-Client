import log from '@codingame/monaco-vscode-log-service-override';
import authentication from '@codingame/monaco-vscode-authentication-service-override';
import comments from '@codingame/monaco-vscode-comments-service-override';
import configuration from '@codingame/monaco-vscode-configuration-service-override';
import dialogs from '@codingame/monaco-vscode-dialogs-service-override';
import environment from '@codingame/monaco-vscode-environment-service-override';
import explorer from '@codingame/monaco-vscode-explorer-service-override';
import extensionGallery from '@codingame/monaco-vscode-extension-gallery-service-override';
import extensions from '@codingame/monaco-vscode-extensions-service-override';
import files from '@codingame/monaco-vscode-files-service-override';
import host from '@codingame/monaco-vscode-host-service-override';
import keybindings from '@codingame/monaco-vscode-keybindings-service-override';
import languages from '@codingame/monaco-vscode-languages-service-override';
import lifecycle from '@codingame/monaco-vscode-lifecycle-service-override';
import markers from '@codingame/monaco-vscode-markers-service-override';
import model from '@codingame/monaco-vscode-model-service-override';
import multiDiff from '@codingame/monaco-vscode-multi-diff-editor-service-override';
import notifications from '@codingame/monaco-vscode-notifications-service-override';
import outline from '@codingame/monaco-vscode-outline-service-override';
import output from '@codingame/monaco-vscode-output-service-override';
import preferences from '@codingame/monaco-vscode-preferences-service-override';
import quickAccess from '@codingame/monaco-vscode-quickaccess-service-override';
import scm from '@codingame/monaco-vscode-scm-service-override';
import search from '@codingame/monaco-vscode-search-service-override';
import secrets from '@codingame/monaco-vscode-secret-storage-service-override';
import storage from '@codingame/monaco-vscode-storage-service-override';
import textmate from '@codingame/monaco-vscode-textmate-service-override';
import theme from '@codingame/monaco-vscode-theme-service-override';
import workingCopy from '@codingame/monaco-vscode-working-copy-service-override';
import type { IEditorOverrideServices } from '@codingame/monaco-vscode-api';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { isPhone } from '../mobile/app';
import { isWeb } from '../web/web';
import { defaultLayout } from './defaults';
import { diskStorage } from './diskStorage';

export async function createServices(bridge:Bridge, app:AppInfo):Promise<IEditorOverrideServices>
{
	// Only one of them can be loaded, both would try to make the layout
	const layout:{ default:()=>IEditorOverrideServices } = isPhone ? await import('@codingame/monaco-vscode-views-service-override') : await import('@codingame/monaco-vscode-workbench-service-override');

	const computer:IEditorOverrideServices = isPhone || isWeb ? {} : await (await import('./computerServices')).createComputerServices(bridge, app);

	return {
		...log(),
		...authentication(),
		...comments(),
		...computer,
		...configuration(),
		...dialogs(),
		...environment(),
		...explorer(),
		...extensions({enableWorkerExtensionHost: true}),
		...extensionGallery({webOnly: true}),
		...files(),
		...host(),
		...keybindings(),
		...languages(),
		...lifecycle(),
		...markers(),
		...model(),
		...multiDiff(),
		...notifications(),
		...outline(),
		...output(),
		...preferences(),
		...quickAccess(),
		...scm(),
		...search(),
		...secrets(),
		...storage({fallbackOverride: defaultLayout, databaseFactories: diskStorage}),
		...textmate(),
		...theme(),
		...layout.default(),
		...workingCopy()
	};
}
