import comments from '@codingame/monaco-vscode-comments-service-override';
import multiDiff from '@codingame/monaco-vscode-multi-diff-editor-service-override';
import scm from '@codingame/monaco-vscode-scm-service-override';
import terminal from '@codingame/monaco-vscode-terminal-service-override';
import type { IEditorOverrideServices } from '@codingame/monaco-vscode-api';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { createTerminalBackend } from './terminal';

/**
 * They need programs, which phones don't have.
 */
export function createComputerServices(bridge:Bridge, app:AppInfo):IEditorOverrideServices
{
	return {
		...comments(),
		...multiDiff(),
		...scm(),
		...terminal(createTerminalBackend(bridge, app))
	};
}
