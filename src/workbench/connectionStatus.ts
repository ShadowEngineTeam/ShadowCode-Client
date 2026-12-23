import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';

export function showConnectionStatus(api:typeof vscode, bridge:Bridge):void
{
	const item:vscode.StatusBarItem = api.window.createStatusBarItem('connection', api.StatusBarAlignment.Left, 1000);
	item.name = 'Connection';
	item.text = '$(debug-disconnect) Reconnecting...';
	item.tooltip = 'Lost the connection to the Shadow Code app. Files cannot be opened until it is back.';
	item.backgroundColor = new api.ThemeColor('statusBarItem.errorBackground');

	const update:()=>void = () => bridge.state === 'connected' ? item.hide() : item.show();
	bridge.onStateChange(update);
	update();
}
