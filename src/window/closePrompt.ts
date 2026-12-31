import { getService, IFileDialogService, IStorageService } from '@codingame/monaco-vscode-api';
import { ConfirmResult } from '@codingame/monaco-vscode-api/vscode/vs/platform/dialogs/common/dialogs';
import { WillSaveStateReason } from '@codingame/monaco-vscode-api/vscode/vs/platform/storage/common/storage';
import type { IWorkingCopy } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/workingCopy/common/workingCopy';
import { IWorkingCopyBackupService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/workingCopy/common/workingCopyBackup.service';
import { IWorkingCopyService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/workingCopy/common/workingCopyService.service';
import type { Bridge } from '../bridge/bridge';

/**
 * Asks about unsaved files before the window closes, then saves the layout.
 */
export async function askBeforeClosing(bridge:Bridge):Promise<void>
{
	let asking:boolean = false;

	bridge.onEvent('window.closeAsked', async () =>
	{
		await bridge.request('window.closeSeen');
		if (asking)
			return;

		asking = true;
		try
		{
			if (!await canClose())
				return;

			const storage:IStorageService = await getService(IStorageService);
			await storage.flush(WillSaveStateReason.SHUTDOWN);
			await bridge.request('window.closeNow');
		}
		finally
		{
			asking = false;
		}
	});

	await bridge.request('window.askBeforeClosing');
}

/**
 * Asks about unsaved files.
 */
export async function canClose():Promise<boolean>
{
	const workingCopies:IWorkingCopyService = await getService(IWorkingCopyService);
	const unsaved:IWorkingCopy[] = [...workingCopies.dirtyWorkingCopies];
	if (unsaved.length === 0)
		return true;

	const dialogs:IFileDialogService = await getService(IFileDialogService);
	const answer:ConfirmResult = await dialogs.showSaveConfirm(unsaved.map((copy) => copy.resource));

	if (answer === ConfirmResult.SAVE)
	{
		for (const copy of unsaved)
			await copy.save();

		// Something could not be saved, or changed again meanwhile
		return !workingCopies.hasDirty;
	}

	if (answer === ConfirmResult.DONT_SAVE)
	{
		// Or they would come back on the next start
		const backups:IWorkingCopyBackupService = await getService(IWorkingCopyBackupService);
		await backups.discardBackups();

		return true;
	}

	return false;
}
