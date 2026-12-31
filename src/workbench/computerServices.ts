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
		...terminal(createTerminalBackend(bridge, app))
	};
}
