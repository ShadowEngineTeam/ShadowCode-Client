import { getService, ICommandService } from '@codingame/monaco-vscode-api';
import * as monaco from 'monaco-editor';
import type { Bridge } from '../bridge/bridge';
import type { DiskProvider } from './diskProvider';
import { toNativePath } from './paths';

/**
 * Updates the editor when other programs change files.
 */
export function followOutsideChanges(bridge:Bridge, disk:DiskProvider):void
{
	bridge.onEvent('fs.changed', (changes) => disk.reportChanges(changes));
	bridge.onEvent('fs.missedChanges', () => checkEverything(disk));

	// Changes made while disconnected were never reported
	bridge.onStateChange((state) =>
	{
		if (state === 'connected')
			checkEverything(disk);
	});
}

async function checkEverything(disk:DiskProvider):Promise<void>
{
	const open:monaco.Uri[] = monaco.editor.getModels().map((model) => model.uri).filter((uri) => uri.scheme === 'file');
	disk.reportChanges(open.map((uri) => ({path: toNativePath(uri), type: 'updated'})));

	const commands:ICommandService = await getService(ICommandService);
	await commands.executeCommand('workbench.files.action.refreshFilesExplorer');
}
