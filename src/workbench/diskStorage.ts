import type { DatabaseFactories } from '@codingame/monaco-vscode-storage-service-override';
import { StorageScope } from '@codingame/monaco-vscode-storage-service-override';
import { VSBuffer } from '@codingame/monaco-vscode-api/vscode/vs/base/common/buffer';
import { Event } from '@codingame/monaco-vscode-api/vscode/vs/base/common/event';
import type { IStorageDatabase, IUpdateRequest } from '@codingame/monaco-vscode-api/vscode/vs/base/parts/storage/common/storage';
import { IFileService } from '@codingame/monaco-vscode-api/vscode/vs/platform/files/common/files.service';
import * as monaco from 'monaco-editor';

/**
 * Remembers the layout, open tabs and history in a file. The browser would forget them, since the port changes on every start.
 */
class DiskStorage implements IStorageDatabase
{
	public readonly onDidChangeItemsExternal:IStorageDatabase['onDidChangeItemsExternal'] = Event.None;

	private readonly file:monaco.Uri;

	public constructor(private readonly files:IFileService, path:string)
	{
		this.file = monaco.Uri.from({scheme: 'vscode-userdata', path});
	}

	public async getItems():Promise<Map<string, string>>
	{
		try
		{
			const {value} = await this.files.readFile(this.file);

			return new Map(Object.entries(JSON.parse(value.toString())));
		}
		catch
		{
			return new Map();
		}
	}

	/**
	 * Reads the file again first, another window could have changed it.
	 */
	public async updateItems({insert, delete: removed}:IUpdateRequest):Promise<void>
	{
		const items:Map<string, string> = await this.getItems();
		insert?.forEach((value, key) => items.set(key, value));
		removed?.forEach((key) => items.delete(key));

		await this.files.writeFile(this.file, VSBuffer.fromString(JSON.stringify(Object.fromEntries(items), null, '\t')));
	}

	public async optimize():Promise<void> {}

	public async close():Promise<void> {}
}

export const diskStorage:DatabaseFactories = {
	[StorageScope.APPLICATION]: (services) => new DiskStorage(services.get(IFileService), '/User/globalStorage/application.json'),
	[StorageScope.PROFILE]: (services) => new DiskStorage(services.get(IFileService), '/User/globalStorage/profile.json'),
	[StorageScope.WORKSPACE]: (services, {id}) => new DiskStorage(services.get(IFileService), `/User/workspaceStorage/${id}/state.json`)
};
