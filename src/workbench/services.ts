import log from '@codingame/monaco-vscode-log-service-override';
import configuration from '@codingame/monaco-vscode-configuration-service-override';
import dialogs from '@codingame/monaco-vscode-dialogs-service-override';
import environment from '@codingame/monaco-vscode-environment-service-override';
import explorer from '@codingame/monaco-vscode-explorer-service-override';
import extensions from '@codingame/monaco-vscode-extensions-service-override';
import files from '@codingame/monaco-vscode-files-service-override';
import host from '@codingame/monaco-vscode-host-service-override';
import keybindings from '@codingame/monaco-vscode-keybindings-service-override';
import languages from '@codingame/monaco-vscode-languages-service-override';
import lifecycle from '@codingame/monaco-vscode-lifecycle-service-override';
import markers from '@codingame/monaco-vscode-markers-service-override';
import model from '@codingame/monaco-vscode-model-service-override';
import notifications from '@codingame/monaco-vscode-notifications-service-override';
import outline from '@codingame/monaco-vscode-outline-service-override';
import output from '@codingame/monaco-vscode-output-service-override';
import preferences from '@codingame/monaco-vscode-preferences-service-override';
import quickAccess from '@codingame/monaco-vscode-quickaccess-service-override';
import search from '@codingame/monaco-vscode-search-service-override';
import storage from '@codingame/monaco-vscode-storage-service-override';
import textmate from '@codingame/monaco-vscode-textmate-service-override';
import theme from '@codingame/monaco-vscode-theme-service-override';
import workbench from '@codingame/monaco-vscode-workbench-service-override';
import workingCopy from '@codingame/monaco-vscode-working-copy-service-override';
import type { IEditorOverrideServices } from '@codingame/monaco-vscode-api';
import { defaultLayout } from './defaults';
import { diskStorage } from './diskStorage';

export function createServices():IEditorOverrideServices
{
	return {
		...log(),
		...configuration(),
		...dialogs(),
		...environment(),
		...explorer(),
		...extensions(),
		...files(),
		...host(),
		...keybindings(),
		...languages(),
		...lifecycle(),
		...markers(),
		...model(),
		...notifications(),
		...outline(),
		...output(),
		...preferences(),
		...quickAccess(),
		...search(),
		...storage({fallbackOverride: defaultLayout, databaseFactories: diskStorage}),
		...textmate(),
		...theme(),
		...workbench(),
		...workingCopy()
	};
}
