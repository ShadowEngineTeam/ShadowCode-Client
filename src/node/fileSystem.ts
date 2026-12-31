import { Buffer } from 'buffer/';
import type { FileInfo } from '../bridge/protocol';
import type { SyncRequest } from '../bridge/syncRequest';
import { createError, splitCallback } from './errors';
import type { StreamModule } from './streams';

/**
 * The files of an extension from the store stay there, it only has their address.
 */
export interface ExtensionFiles
{
	/**
	 * What the extension thinks its folder is called.
	 */
	path:string;
	/**
	 * Where it really is, for other programs. Null when it's a part of the page.
	 */
	disk:string | null;
	/**
	 * Null when there is no such file.
	 */
	read(path:string):Uint8Array | null;
	list(path:string):{ name:string; isFolder:boolean }[] | null;
}

type Anything = (...args:any[])=>any;
type Format = string | { encoding?:string; flag?:string } | null;

const ERRORS:Record<string, string> = {NotFound: 'ENOENT', Exists: 'EEXIST', NotADirectory: 'ENOTDIR', IsADirectory: 'EISDIR', NoSpace: 'ENOSPC', NoPermissions: 'EACCES'};

const KINDS:Record<string, boolean> = {isDirectory: false, isFile: false, isSymbolicLink: false, isFIFO: false, isSocket: false, isBlockDevice: false, isCharacterDevice: false};

function addKinds(target:object, isFolder:boolean):object
{
	for (const [name, value] of Object.entries(KINDS))
		Object.defineProperty(target, name, {value: () => name === 'isDirectory' ? isFolder : name === 'isFile' ? !isFolder : value});

	return target;
}

const getEncoding = (format?:Format):string | undefined => (typeof format === 'string' ? format : format?.encoding) || undefined;

/**
 * An open file. All of it is in memory, and it's written when it closes.
 */
interface OpenFile
{
	path:string;
	content:Buffer;
	position:number;
	isChanged:boolean;
}

export interface FileSystem
{
	fs:Record<string, unknown>;
	exists(path:string):boolean;
	read(path:string):Uint8Array;
}

/**
 * Node's fs, with the requests that the editor uses for files too.
 */
export function createFileSystem(request:SyncRequest, files:ExtensionFiles, resolve:(path:string)=>string, {Readable, Writable}:StreamModule):FileSystem
{
	const isOwn = (path:string):boolean => path === files.path || path.startsWith(`${files.path}/`);
	const toPath = (name:unknown):string =>
	{
		const text:string = name instanceof URL ? decodeURIComponent(name.pathname) : name instanceof Uint8Array ? Buffer.from(name).toString() : String(name);

		return resolve(text);
	};

	function ask<T>(name:unknown, action:string, run:()=>T):T
	{
		try
		{
			return run();
		}
		catch (error)
		{
			throw createError(ERRORS[(error as { code?:string }).code ?? ''] ?? 'EIO', `${action} '${name}'`, {syscall: action, path: String(name)});
		}
	}

	const notFound = (name:unknown, action:string):Error => createError('ENOENT', `no such file or directory, ${action} '${name}'`, {syscall: action, path: String(name)});

	function stat(name:unknown, settings?:{ throwIfNoEntry?:boolean; bigint?:boolean }):object | undefined
	{
		const path:string = toPath(name);
		let info:FileInfo;
		try
		{
			if (isOwn(path))
			{
				const content:Uint8Array | null = files.read(path);
				if (!content && !files.list(path))
					throw notFound(name, 'stat');
				info = {type: content ? 'file' : 'directory', size: content?.length ?? 0, mtime: 0, readonly: true};
			}
			else
				info = ask(name, 'stat', () => request('fs.stat', {path}));
		}
		catch (error)
		{
			if (settings?.throwIfNoEntry === false)
				return undefined;

			throw error;
		}

		const time:Date = new Date(info.mtime);
		const isFolder:boolean = info.type === 'directory';
		const toNumber = (value:number):number | bigint => settings?.bigint ? BigInt(Math.floor(value)) : value;

		return addKinds({
			dev: toNumber(1), ino: toNumber(hash(path)), mode: toNumber(isFolder ? 0o40755 : 0o100644), nlink: toNumber(1), uid: toNumber(0), gid: toNumber(0), size: toNumber(info.size), blocks: toNumber(Math.ceil(info.size / 512)),
			mtimeMs: toNumber(info.mtime), ctimeMs: toNumber(info.mtime), atimeMs: toNumber(info.mtime), birthtimeMs: toNumber(info.mtime), mtime: time, ctime: time, atime: time, birthtime: time
		}, isFolder);
	}

	function exists(name:unknown):boolean
	{
		try
		{
			return stat(name, {throwIfNoEntry: false}) !== undefined;
		}
		catch
		{
			return false;
		}
	}

	function read(name:unknown):Buffer
	{
		if (typeof name === 'number')
			return getOpen(name).content;

		const path:string = toPath(name);
		const content:Uint8Array | null = isOwn(path) ? files.read(path) : ask(name, 'open', () => request('fs.readFile', {path}));
		if (!content)
			throw notFound(name, 'open');

		return Buffer.from(content);
	}

	function readFile(name:unknown, format?:Format):unknown
	{
		const encoding:string | undefined = getEncoding(format);
		const content:Buffer = read(name);

		return encoding ? content.toString(encoding as 'utf8') : content;
	}

	function change(name:unknown, action:string, run:(path:string)=>void):void
	{
		const path:string = toPath(name);
		if (isOwn(path))
			throw createError('EACCES', `permission denied, ${action} '${name}'`, {syscall: action, path});

		ask(name, action, () => run(path));
	}

	const toBuffer = (content:unknown, format?:Format):Buffer => typeof content === 'string' ? Buffer.from(content, (getEncoding(format) ?? 'utf8') as 'utf8') : ArrayBuffer.isView(content) ? Buffer.from(content.buffer as ArrayBuffer, content.byteOffset, content.byteLength) : Buffer.from(String(content));
	const save = (path:unknown, content:Buffer):void => change(path, 'open', (target) => request('fs.writeFile', {path: target, create: true, overwrite: true}, content));

	function writeFile(name:unknown, content:unknown, format?:Format):void
	{
		if (typeof name === 'number')
		{
			write(name, toBuffer(content, format));

			return;
		}
		if (typeof format === 'object' && format?.flag?.startsWith('a'))
			appendFile(name, content, format);
		else if (typeof format === 'object' && format?.flag?.includes('x') && exists(name))
			throw createError('EEXIST', `file already exists, open '${name}'`);
		else
			save(name, toBuffer(content, format));
	}

	function appendFile(name:unknown, content:unknown, format?:Format):void
	{
		save(name, Buffer.concat([exists(name) ? read(name) : Buffer.alloc(0), toBuffer(content, format)]));
	}

	function makeFolder(name:unknown, settings?:{ recursive?:boolean } | number):string | undefined
	{
		const isRecursive:boolean = typeof settings === 'object' && settings?.recursive === true;
		const isThere:boolean = exists(name);
		if (isThere && !isRecursive)
			throw createError('EEXIST', `file already exists, mkdir '${name}'`);
		if (!isThere)
			change(name, 'mkdir', (path) => request('fs.createFolder', {path}));

		return isRecursive && !isThere ? toPath(name) : undefined;
	}

	function remove(name:unknown, settings?:{ recursive?:boolean; force?:boolean }):void
	{
		if (settings?.force && !exists(name))
			return;

		change(name, 'unlink', (path) => request('fs.delete', {path, recursive: settings?.recursive ?? false, useTrash: false}));
	}

	function readFolder(name:unknown, settings?:Format & { withFileTypes?:boolean; recursive?:boolean }):unknown[]
	{
		const list = (folder:string):{ name:string; isFolder:boolean }[] =>
		{
			const entries = isOwn(folder) ? files.list(folder) : ask(name, 'scandir', () => request('fs.readDir', {path: folder})).map((entry) => ({name: entry.name, isFolder: entry.type === 'directory'}));
			if (!entries)
				throw notFound(name, 'scandir');

			return entries;
		};
		const start:string = toPath(name);
		const found:{ name:string; isFolder:boolean; parent:string }[] = [];
		const add = (folder:string, prefix:string):void =>
		{
			for (const entry of list(folder))
			{
				found.push({...entry, name: prefix + entry.name, parent: folder});
				if (settings?.recursive && entry.isFolder)
					add(`${folder}/${entry.name}`, `${prefix}${entry.name}/`);
			}
		};
		add(start, '');

		return found.map((entry) => settings?.withFileTypes ? addKinds({name: entry.name.split('/').pop(), parentPath: entry.parent, path: entry.parent}, entry.isFolder) : entry.name);
	}

	const opened:Map<number, OpenFile> = new Map();
	let nextId:number = 10;
	function getOpen(id:number):OpenFile
	{
		const file:OpenFile | undefined = opened.get(id);
		if (!file)
			throw createError('EBADF', 'bad file descriptor');

		return file;
	}

	function open(name:unknown, flags:string | number = 'r'):number
	{
		const kind:string = typeof flags === 'number' ? (flags & 3 ? flags & 1024 ? 'a' : flags & 512 ? 'w' : 'r+' : 'r') : flags;
		if (kind.includes('x') && exists(name))
			throw createError('EEXIST', `file already exists, open '${name}'`);

		const isNew:boolean = kind.startsWith('w') || (kind.startsWith('a') && !exists(name));
		const content:Buffer = isNew ? Buffer.alloc(0) : read(name);
		const id:number = nextId++;
		opened.set(id, {path: toPath(name), content, position: kind.startsWith('a') ? content.length : 0, isChanged: isNew});

		return id;
	}

	function close(id:number):void
	{
		sync(id);
		opened.delete(id);
	}

	function sync(id:number):void
	{
		const file:OpenFile = getOpen(id);
		if (file.isChanged)
			save(file.path, file.content);
		file.isChanged = false;
	}

	/**
	 * @return How much was read.
	 */
	function readOpen(id:number, target:Uint8Array | { buffer:Uint8Array; offset?:number; length?:number; position?:number | null }, offset:unknown = 0, length?:number, position?:number | bigint | null):number
	{
		const file:OpenFile = getOpen(id);
		const settings = (ArrayBuffer.isView(target) ? typeof offset === 'object' && offset !== null ? offset : {offset, length, position} : target) as { offset?:number; length?:number; position?:number | null };
		const buffer:Uint8Array = ArrayBuffer.isView(target) ? target as Uint8Array : target.buffer;
		const from:number = settings.position === null || settings.position === undefined || settings.position < 0 ? file.position : Number(settings.position);
		const start:number = settings.offset ?? 0;
		const part:Uint8Array = file.content.subarray(from, from + (settings.length ?? buffer.length - start));
		buffer.set(part, start);
		if (from === file.position)
			file.position += part.length;

		return part.length;
	}

	function write(id:number, content:unknown, offset?:unknown, length?:unknown, position?:number | null):number
	{
		const file:OpenFile = getOpen(id);
		const isText:boolean = typeof content === 'string';
		const all:Buffer = toBuffer(content);
		const part:Buffer = isText ? all : all.subarray(Number(offset ?? 0), Number(offset ?? 0) + Number(length ?? all.length)) as Buffer;
		const at:number = (isText ? offset as number | null : position) ?? file.position;
		const size:number = Math.max(file.content.length, at + part.length);
		if (size > file.content.length)
			file.content = Buffer.concat([file.content, Buffer.alloc(size - file.content.length)]);
		file.content.set(part, at);
		file.position = at + part.length;
		file.isChanged = true;

		return part.length;
	}

	const nothing = ():void => {};
	const simple:Record<string, Anything> = {
		access: (name:unknown) => void stat(name),
		appendFile,
		chmod: nothing,
		chown: nothing,
		close,
		copyFile: (from:unknown, to:unknown) => save(to, read(from)),
		cp: (from:unknown, to:unknown) => copy(toPath(from), toPath(to)),
		fchmod: nothing,
		fdatasync: sync,
		fstat: (id:number) => stat(getOpen(id).path) ?? {size: getOpen(id).content.length},
		fsync: sync,
		ftruncate: (id:number, length:number = 0) => Object.assign(getOpen(id), {content: Buffer.concat([getOpen(id).content.subarray(0, length)]), isChanged: true}),
		futimes: nothing,
		lchmod: nothing,
		link: (from:unknown, to:unknown) => save(to, read(from)),
		lstat: stat,
		lutimes: nothing,
		mkdir: makeFolder,
		mkdtemp: (prefix:string) =>
		{
			const name:string = prefix + Math.random().toString(36).slice(2, 8);
			makeFolder(name, {recursive: true});

			return name;
		},
		open,
		opendir: (name:unknown) =>
		{
			const entries:unknown[] = readFolder(name, {withFileTypes: true} as never);

			return {path: name, readSync: () => entries.shift() ?? null, read: async () => entries.shift() ?? null, closeSync: nothing, close: async () => {}, async *[Symbol.asyncIterator]() { yield* entries; }};
		},
		readFile,
		readdir: readFolder,
		readlink: (name:unknown) =>
		{
			throw createError('EINVAL', `invalid argument, readlink '${name}'`);
		},
		realpath: (name:unknown) =>
		{
			stat(name);

			return toPath(name);
		},
		rename: (from:unknown, to:unknown) => change(from, 'rename', (path) => request('fs.rename', {path, newPath: toPath(to), overwrite: true})),
		rm: remove,
		rmdir: remove,
		stat,
		statfs: () => ({type: 0, bsize: 4096, blocks: 1e6, bfree: 1e6, bavail: 1e6, files: 0, ffree: 0}),
		symlink: (from:unknown, to:unknown) => copy(toPath(from), toPath(to)),
		truncate: (name:unknown, length:number = 0) => save(name, read(name).subarray(0, length) as Buffer),
		unlink: remove,
		utimes: nothing,
		writeFile
	};

	function copy(from:string, to:string):void
	{
		if (!(stat(from) as { isDirectory():boolean }).isDirectory())
		{
			save(to, read(from));

			return;
		}

		makeFolder(to, {recursive: true});
		for (const name of readFolder(from) as string[])
			copy(`${from}/${name}`, `${to}/${name}`);
	}

	class ReadStream extends (Readable as new(settings:object)=>any)
	{
		public constructor(public readonly path:unknown, settings?:any)
		{
			let content:Uint8Array | null = null;
			let position:number = 0;
			super({
				highWaterMark: 65536,
				...(typeof settings === 'string' ? {encoding: settings} : settings),
				read(this:any, size:number)
				{
					try
					{
						content ??= (settings?.fd === undefined || settings.fd === null ? read(path) : getOpen(settings.fd).content).subarray(settings?.start ?? 0, settings?.end === undefined ? undefined : settings.end + 1);
						this.push(position < content.length ? Buffer.from(content.subarray(position, position += size)) : null);
					}
					catch (error)
					{
						this.destroy(error);
					}
				}
			});
			queueMicrotask(() =>
			{
				this['emit']('open', 0);
				this['emit']('ready');
			});
		}

		public close(done?:Anything):void
		{
			this['destroy'](null, done);
		}
	}

	class WriteStream extends (Writable as new(settings:object)=>any)
	{
		public bytesWritten:number = 0;

		public constructor(public readonly path:unknown, settings?:any)
		{
			const parts:Buffer[] = [];
			const isAdded:boolean = String(settings?.flags ?? 'w').startsWith('a');
			super({
				...(typeof settings === 'object' ? settings : {}),
				write(this:WriteStream, part:unknown, encoding:string, done:Anything)
				{
					const buffer:Buffer = toBuffer(part, encoding === 'buffer' ? undefined : encoding);
					parts.push(buffer);
					this.bytesWritten += buffer.length;
					done();
				},
				final(done:Anything)
				{
					try
					{
						(isAdded ? appendFile : writeFile)(path, Buffer.concat(parts));
						done();
					}
					catch (error)
					{
						done(error);
					}
				}
			});
			queueMicrotask(() =>
			{
				this['emit']('open', 0);
				this['emit']('ready');
			});
		}

		public close(done?:Anything):void
		{
			this['end'](done);
		}
	}

	const {EventEmitter} = Readable as unknown as { EventEmitter:new()=>any };
	const watch = ():object => Object.assign(new EventEmitter(), {close: nothing, ref: nothing, unref: nothing});
	const promises:Record<string, unknown> = {constants: {F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1}, watch: async function*() {}};
	const fs:Record<string, unknown> = {
		promises,
		constants: {F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, COPYFILE_EXCL: 1, S_IFMT: 0o170000, S_IFREG: 0o100000, S_IFDIR: 0o40000, S_IFLNK: 0o120000},
		F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1,
		ReadStream, WriteStream,
		Stats: class Stats {},
		Dirent: class Dirent {},
		createReadStream: (path:unknown, settings?:unknown) => new ReadStream(path, settings),
		createWriteStream: (path:unknown, settings?:unknown) => new WriteStream(path, settings),
		existsSync: exists,
		exists: (name:unknown, callback:(exists:boolean)=>void) => queueMicrotask(() => callback(exists(name))),
		readSync: readOpen,
		read: (id:number, buffer:Uint8Array, ...all:any[]) =>
		{
			const [args, callback] = splitCallback(all);
			queueMicrotask(() =>
			{
				try
				{
					callback?.(null, readOpen(id, buffer, ...args as [number]), buffer);
				}
				catch (error)
				{
					callback?.(error);
				}
			});
		},
		writeSync: write,
		write: (id:number, content:unknown, ...all:any[]) =>
		{
			const [args, callback] = splitCallback(all);
			queueMicrotask(() =>
			{
				try
				{
					callback?.(null, write(id, content, ...args as [number]), content);
				}
				catch (error)
				{
					callback?.(error);
				}
			});
		},
		watch, watchFile: watch, unwatchFile: nothing
	};
	for (const [name, run] of Object.entries(simple))
	{
		fs[`${name}Sync`] = run;
		const later = async (...args:any[]):Promise<any> => run(...args);
		promises[name] = later;
		fs[name] = (...all:any[]) =>
		{
			const [args, callback] = splitCallback(all);
			later(...args).then((result:unknown) => callback?.(null, result), (error:unknown) =>
			{
				if (!callback)
					throw error;
				callback(error);
			});
		};
	}
	for (const name of ['realpath', 'realpathSync'])
		(fs[name] as { native?:unknown }).native = fs[name];
	promises['open'] = async (name:unknown, flags?:string) =>
	{
		const id:number = open(name, flags);

		return {
			fd: id,
			appendFile: async (content:unknown) => void write(id, content),
			close: async () => close(id),
			createReadStream: (settings?:object) => new ReadStream(name, settings),
			createWriteStream: (settings?:object) => new WriteStream(name, settings),
			read: async (target:Uint8Array, ...args:any[]) => ({bytesRead: readOpen(id, target, ...args as [number]), buffer: target}),
			readFile: async (format?:Format) => readFile(id, format),
			stat: async () => stat(name),
			sync: async () => sync(id),
			datasync: async () => sync(id),
			truncate: async (length?:number) => simple['ftruncate']!(id, length),
			write: async (content:unknown, ...args:any[]) => ({bytesWritten: write(id, content, ...args as [number]), buffer: content}),
			writeFile: async (content:unknown) => void write(id, content),
			async [Symbol.asyncDispose ?? Symbol.for('asyncDispose')]() { close(id); }
		};
	};

	return {fs, exists, read: (path) => read(path)};
}

/**
 * Files have no number here, but some code compares it.
 */
function hash(text:string):number
{
	let value:number = 7;
	for (let i:number = 0; i < text.length; i++)
		value = (value * 31 + text.charCodeAt(i)) | 0;

	return value >>> 0;
}
