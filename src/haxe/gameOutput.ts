import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';

/**
 * Shows the traces of the mod while it runs in the game.
 */
export function registerGameOutput(api:typeof vscode, bridge:Bridge):void
{
	const output:vscode.OutputChannel = api.window.createOutputChannel('Game');
	bridge.onEvent('game.trace', ({text}) => output.append(text));
}
