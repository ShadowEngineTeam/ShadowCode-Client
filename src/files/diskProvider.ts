import { Emitter, Event } from '@codingame/monaco-vscode-api/vscode/vs/base/common/event';
import type { IDisposable } from '@codingame/monaco-vscode-api/vscode/vs/base/common/lifecycle';
import type { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import {
	FileChangeType,
	FilePermission,
	FileSystemProviderCapabilities,
	FileSystemProviderError,
	FileSystemProviderErrorCode,
	FileType,
	type IFileChange,
	type IFileDeleteOptions,
	type IFileOverwriteOptions,
	type IFileSystemProviderWithFileReadWriteCapability,
	type IFileWriteOptions,
	type IStat
} from '@codingame/monaco-vscode-api/vscode/vs/platform/files/common/files';
import { type Bridge, BridgeError } from '../bridge/bridge';
import type { AppInfo, DirectoryEntry, ErrorCode, FileChange, FileInfo, FileType as BridgeFileType } from '../bridge/protocol';
import { toFileUri, toNativePath } from './paths';

const ERROR_CODES:Partial<Record<ErrorCode, FileSystemProviderErrorCode>> = {
	NotFound: FileSystemProviderErrorCode.FileNotFound,
	Exists: FileSystemProviderErrorCode.FileExists,
	NotADirectory: FileSystemProviderErrorCode.FileNotADirectory,
	IsADirectory: FileSystemProviderErrorCode.FileIsADirectory,
	NoPermissions: FileSystemProviderErrorCode.NoPermissions,
	NoSpace: FileSystemProviderErrorCode.FileExceedsStorageQuota,
	Disconnected: FileSystemProviderErrorCode.Unavailable
};

const FILE_TYPES:Record<BridgeFileType, FileType> = {
	file: FileType.File,
	directory: FileType.Directory
};

const CHANGE_TYPES:Record<FileChange['type'], FileChangeType> = {
	added: FileChangeType.ADDED,
	updated: FileChangeType.UPDATED,
	deleted: FileChangeType.DELETED
};

/**
 * Gives VS Code access to the real files.
 */
export class DiskProvider implements IFileSystemProviderWithFileReadWriteCapability
{
	public readonly capabilities:FileSystemProviderCapabilities;
	public readonly onDidChangeCapabilities:Event<void> = Event.None;
	public readonly onDidChangeFile:Event<readonly IFileChange[]>;

	private readonly changeEmitter:Emitter<readonly IFileChange[]> = new Emitter();

	/**
	 * Paths are looked up inside of `base` when there is one.
	 */
	public constructor(private readonly bridge:Bridge, app:AppInfo, private readonly base:string = '')
	{
		this.onDidChangeFile = this.changeEmitter.event;
		this.capabilities = FileSystemProviderCapabilities.FileReadWrite | FileSystemProviderCapabilities.Trash;
		if (app.platform === 'Linux')
			this.capabilities |= FileSystemProviderCapabilities.PathCaseSensitive;
	}

	public async stat(uri:URI):Promise<IStat>
	{
		const info:FileInfo = await convertErrors(this.bridge.request('fs.stat', {path: this.toPath(uri)}));

		return {
			type: FILE_TYPES[info.type],
			size: info.size,
			ctime: 0,
			mtime: info.mtime,
			permissions: info.readonly ? FilePermission.Readonly : undefined
		};
	}

	public async readdir(uri:URI):Promise<[string, FileType][]>
	{
		const entries:DirectoryEntry[] = await convertErrors(this.bridge.request('fs.readDir', {path: this.toPath(uri)}));

		return entries.map((entry) => [entry.name, FILE_TYPES[entry.type]]);
	}

	public readFile(uri:URI):Promise<Uint8Array>
	{
		return convertErrors(this.bridge.request('fs.readFile', {path: this.toPath(uri)}));
	}

	public async writeFile(uri:URI, content:Uint8Array, options:IFileWriteOptions):Promise<void>
	{
		const {create, overwrite} = options;
		await convertErrors(this.bridge.request('fs.writeFile', {path: this.toPath(uri), create, overwrite}, content));
	}

	public async mkdir(uri:URI):Promise<void>
	{
		await convertErrors(this.bridge.request('fs.createFolder', {path: this.toPath(uri)}));
	}

	public async delete(uri:URI, options:IFileDeleteOptions):Promise<void>
	{
		const {recursive, useTrash} = options;
		await convertErrors(this.bridge.request('fs.delete', {path: this.toPath(uri), recursive, useTrash}));
	}

	public async rename(from:URI, to:URI, options:IFileOverwriteOptions):Promise<void>
	{
		const {overwrite} = options;
		await convertErrors(this.bridge.request('fs.rename', {path: this.toPath(from), newPath: this.toPath(to), overwrite}));
	}

	/**
	 * The app watches the whole folder already.
	 */
	public watch():IDisposable
	{
		return {dispose: () => {}};
	}

	public reportChanges(changes:FileChange[]):void
	{
		this.changeEmitter.fire(changes.map((change) => ({type: CHANGE_TYPES[change.type], resource: toFileUri(change.path)})));
	}

	private toPath(uri:URI):string
	{
		return this.base + toNativePath(uri);
	}
}

async function convertErrors<T>(request:Promise<T>):Promise<T>
{
	try
	{
		return await request;
	}
	catch (error)
	{
		if (!(error instanceof BridgeError))
			throw error;

		throw FileSystemProviderError.create(error.message, ERROR_CODES[error.code] ?? FileSystemProviderErrorCode.Unknown);
	}
}
