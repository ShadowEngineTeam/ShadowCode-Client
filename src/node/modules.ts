import { posix, win32 } from '@codingame/monaco-vscode-api/vscode/vs/base/common/path';
import { Buffer } from 'buffer/';
import type { SyncRequest } from '../bridge/syncRequest';
import type { FileInfo } from '../bridge/protocol';
import type { NodeOptions } from './channel';
import { type Command, readCommand } from './commands';
import { EventEmitter } from './emitter';
import { MODULES } from './support';

type Callback = (error:unknown, ...results:unknown[])=>void;
type Anything = (...args:any[])=>any;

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
	 * Null when there is no such file.
	 */
	read(path:string):Uint8Array | null;
	list(path:string):{ name:string; isFolder:boolean }[] | null;
}

export interface SoundPlayer
{
	play(sound:Uint8Array, onEnd:()=>void):()=>void;
}

export interface NodeModules
{
	process:object;
	require(name:string):unknown;
}

/**
 * Also on Windows, extensions write scripts for PowerShell there to play a sound.
 */
const getPlatform = (platform:string):string => platform === 'Mac' ? 'darwin' : 'linux';

function createError(code:string, message:string):Error
{
	return Object.assign(new Error(`${code}: ${message}`), {code, errno: -2});
}

function splitCallback(args:any[]):[args:any[], callback:Callback | null]
{
	const last:unknown = args.at(-1);

	return typeof last === 'function' ? [args.slice(0, -1), last as Callback] : [args, null];
}

/**
 * A small part of Node, enough for extensions that only use files or play sounds.
 */
export function createModules(options:NodeOptions, request:SyncRequest, files:ExtensionFiles, sounds:SoundPlayer, log:(message:string)=>void):NodeModules
{
	const path:typeof posix = options.platform === 'Windows' ? win32 : posix;
	const temporary:string = `${options.userData}/tmp`;
	const isOwn = (name:string):boolean => name === files.path || name.startsWith(`${files.path}/`);
	const toPath = (name:string | URL | Uint8Array):string =>
	{
		const text:string = name instanceof URL ? decodeURIComponent(name.pathname) : name instanceof Uint8Array ? Buffer.from(name).toString() : name;

		// The path of the extension always has /
		return isOwn(posix.normalize(text.replaceAll('\\', '/'))) ? posix.normalize(text.replaceAll('\\', '/')) : path.resolve(options.root, text);
	};

	/**
	 * With the errors that Node has.
	 */
	function ask<T>(name:string, action:string, run:()=>T):T
	{
		try
		{
			return run();
		}
		catch (error)
		{
			const codes:Record<string, string> = {NotFound: 'ENOENT', Exists: 'EEXIST', NotADirectory: 'ENOTDIR', IsADirectory: 'EISDIR', NoPermissions: 'EACCES'};
			throw createError(codes[(error as { code?:string }).code ?? ''] ?? 'EIO', `${action} '${name}'`);
		}
	}

	function stat(name:string):object
	{
		const target:string = toPath(name);
		let info:FileInfo;
		if (isOwn(target))
		{
			const content:Uint8Array | null = files.read(target);
			if (!content && !files.list(target))
				throw createError('ENOENT', `no such file or directory, stat '${name}'`);
			info = {type: content ? 'file' : 'directory', size: content?.length ?? 0, mtime: 0, readonly: true};
		}
		else
			info = ask(name, 'stat', () => request('fs.stat', {path: target}));

		const time:Date = new Date(info.mtime);

		return {
			size: info.size, mode: 0o644, mtimeMs: info.mtime, ctimeMs: info.mtime, birthtimeMs: info.mtime, mtime: time, ctime: time, birthtime: time,
			isDirectory: () => info.type === 'directory',
			isFile: () => info.type === 'file',
			isSymbolicLink: () => false
		};
	}

	function exists(name:string):boolean
	{
		try
		{
			stat(name);

			return true;
		}
		catch
		{
			return false;
		}
	}

	function readFile(name:string, format?:string | { encoding?:string }):unknown
	{
		const target:string = toPath(name);
		const content:Uint8Array | null = isOwn(target) ? files.read(target) : ask(name, 'open', () => request('fs.readFile', {path: target}));
		if (!content)
			throw createError('ENOENT', `no such file or directory, open '${name}'`);

		const encoding:string | undefined = typeof format === 'string' ? format : format?.encoding;
		const buffer:Buffer = Buffer.from(content);

		return encoding ? buffer.toString(encoding as 'utf8') : buffer;
	}

	function change(name:string, action:string, run:(target:string)=>void):void
	{
		const target:string = toPath(name);
		if (isOwn(target))
			throw createError('EACCES', `${action} '${name}'`);

		ask(name, action, () => run(target));
	}

	const writeFile = (name:string, content:string | Uint8Array, format?:string | { encoding?:string }):void =>
		change(name, 'open', (target) => request('fs.writeFile', {path: target, create: true, overwrite: true}, Buffer.from(content as string, (typeof format === 'string' ? format : format?.encoding ?? 'utf8') as 'utf8')));

	const makeFolder = (name:string):void => change(name, 'mkdir', (target) => request('fs.createFolder', {path: target}));
	const remove = (name:string, settings?:{ recursive?:boolean; force?:boolean }):void =>
	{
		if (settings?.force && !exists(name))
			return;

		change(name, 'unlink', (target) => request('fs.delete', {path: target, recursive: settings?.recursive ?? false, useTrash: false}));
	};

	const simple:Record<string, Anything> = {
		access: (name:string) => void stat(name),
		appendFile: (name:string, content:string | Uint8Array) => writeFile(name, Buffer.concat([exists(name) ? readFile(name) as Buffer : Buffer.alloc(0), Buffer.from(content as string)])),
		copyFile: (from:string, to:string) => writeFile(to, readFile(from) as Uint8Array),
		lstat: stat,
		mkdir: makeFolder,
		mkdtemp: (prefix:string) =>
		{
			const name:string = prefix + Math.random().toString(36).slice(2, 8);
			makeFolder(name);

			return name;
		},
		readFile,
		readdir: (name:string, settings?:{ withFileTypes?:boolean }) =>
		{
			const target:string = toPath(name);
			const entries = isOwn(target) ? files.list(target) : ask(name, 'scandir', () => request('fs.readDir', {path: target})).map((entry) => ({name: entry.name, isFolder: entry.type === 'directory'}));
			if (!entries)
				throw createError('ENOENT', `no such file or directory, scandir '${name}'`);

			return settings?.withFileTypes
				? entries.map((entry) => ({name: entry.name, isDirectory: () => entry.isFolder, isFile: () => !entry.isFolder, isSymbolicLink: () => false}))
				: entries.map((entry) => entry.name);
		},
		realpath: (name:string) => name,
		rename: (from:string, to:string) => change(from, 'rename', (target) => request('fs.rename', {path: target, newPath: toPath(to), overwrite: true})),
		rm: remove,
		rmdir: remove,
		stat,
		unlink: remove,
		writeFile
	};
	const promises:Record<string, Anything> = {};
	const fs:Record<string, unknown> = {
		promises,
		constants: {F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1},
		existsSync: exists,
		exists: (name:string, callback:(exists:boolean)=>void) => queueMicrotask(() => callback(exists(name))),
		watch: () => Object.assign(new EventEmitter(), {close: () => {}}),
		watchFile: () => {},
		unwatchFile: () => {}
	};
	for (const [name, run] of Object.entries(simple))
	{
		fs[`${name}Sync`] = run;
		promises[name] = async (...args:any[]) => run(...args);
		fs[name] = (...all:any[]) =>
		{
			const [args, callback] = splitCallback(all);
			promises[name]!(...args).then((result:unknown) => callback?.(null, result), (error:unknown) => callback?.(error));
		};
	}

	/**
	 * What a started program looks like.
	 */
	class Process extends EventEmitter
	{
		public readonly pid:number = Math.floor(Math.random() * 30000) + 1000;
		public readonly stdout:EventEmitter = new EventEmitter();
		public readonly stderr:EventEmitter = new EventEmitter();
		public readonly stdin:object = {write: () => true, end: () => {}, on: () => {}};
		public exitCode:number | null = null;
		public killed:boolean = false;
		private stop:()=>void = () => {};

		public constructor(command:Command)
		{
			super();

			// After whoever started it added its listeners
			setTimeout(() =>
			{
				if (command.kind === 'unknown')
				{
					this.emit('error', createError('ENOENT', `spawn ${command.program}`));
					this.end(-2);
				}
				else if (command.kind === 'lookup')
					this.end(command.exists ? 0 : 1);
				else if (!this.killed)
				{
					this.emit('spawn');
					this.stop = sounds.play(readFile(command.path) as Uint8Array, () => this.end(0));
				}
			});
		}

		public kill():boolean
		{
			this.killed = true;
			this.stop();
			this.end(null);

			return true;
		}

		public ref():void {}

		public unref():void {}

		private end(code:number | null):void
		{
			if (this.exitCode !== null)
				return;

			this.exitCode = code ?? 143;
			this.emit('exit', code, code === null ? 'SIGTERM' : null);
			this.emit('close', code, code === null ? 'SIGTERM' : null);
		}
	}

	function read(program:string, args:string[]):Command
	{
		const command:Command = readCommand(program, args, (name) => exists(name));
		if (command.kind === 'unknown')
			log(`The program "${command.program}" can't be started here`);

		return command;
	}

	function start(program:string, args:string[], callback:Callback | null):Process
	{
		const started:Process = new Process(read(program, args));
		if (callback)
		{
			let error:unknown = null;
			started.on('error', (found) => error = found);
			started.on('close', (code) => callback(error ?? (code === 0 ? null : Object.assign(new Error(`Command failed: ${program}`), {code, killed: started.killed})), '', ''));
		}

		return started;
	}

	function runNow(program:string, args:string[]):{ status:number; error?:Error }
	{
		const command:Command = read(program, args);
		if (command.kind === 'sound')
			sounds.play(readFile(command.path) as Uint8Array, () => {});

		return command.kind === 'unknown' ? {status: -2, error: createError('ENOENT', `spawnSync ${command.program}`)} : {status: command.kind === 'lookup' && !command.exists ? 1 : 0};
	}

	function runOrThrow(program:string, args:string[], settings?:{ encoding?:string }):unknown
	{
		const {status, error} = runNow(program, args);
		if (status !== 0)
			throw error ?? Object.assign(new Error(`Command failed: ${program}`), {status});

		return settings?.encoding ? '' : Buffer.alloc(0);
	}

	const toArgs = (value:unknown):string[] => Array.isArray(value) ? value.map(String) : [];
	const events:object = Object.assign(EventEmitter, {EventEmitter, once: (emitter:EventEmitter, name:string) => new Promise((resolve) => emitter.once(name, (...args) => resolve(args)))});
	const failingRequest = (...all:any[]):EventEmitter =>
	{
		const found:EventEmitter = Object.assign(new EventEmitter(), {end: () => {}, write: () => {}, destroy: () => {}, setTimeout: () => {}, setHeader: () => {}});
		setTimeout(() => found.emit('error', createError('ENOTSUP', `Downloads don't work in extensions here: ${String(all[0]).slice(0, 100)}`)));

		return found;
	};

	const process:object = Object.assign(new EventEmitter(), {
		arch: 'arm64',
		argv: ['node'],
		cwd: () => options.root,
		env: {HOME: options.userData, USERPROFILE: options.userData, PATH: '', TMPDIR: temporary},
		exit: () => {},
		hrtime: Object.assign(() => [Math.floor(performance.now() / 1000), Math.floor(performance.now() % 1000 * 1000000)], {bigint: () => BigInt(Math.floor(performance.now() * 1000000))}),
		memoryUsage: () => ({rss: 0, heapTotal: 0, heapUsed: 0, external: 0}),
		nextTick: (run:Anything, ...args:unknown[]) => queueMicrotask(() => run(...args)),
		pid: 1,
		platform: getPlatform(options.platform),
		stderr: {write: (text:string) => log(text)},
		stdout: {write: (text:string) => log(text)},
		uptime: () => performance.now() / 1000,
		version: 'v22.0.0',
		versions: {node: '22.0.0'}
	});

	const format = (...args:unknown[]):string => args.map((arg) => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' ');
	const assert = (value:unknown, message?:string):void =>
	{
		if (!value)
			throw new Error(message ?? 'Assertion failed');
	};
	const equal = (a:unknown, b:unknown, message?:string):void => assert(Object.is(a, b), message);

	const modules:Record<string, unknown> = {
		assert: Object.assign(assert, {ok: assert, equal, strictEqual: equal}),
		buffer: {Buffer},
		child_process: {
			ChildProcess: Process,
			exec: (command:string, ...rest:any[]) => start(command, [], splitCallback(rest)[1]),
			execFile: (program:string, ...rest:any[]) => start(program, toArgs(rest[0]), splitCallback(rest)[1]),
			execFileSync: (program:string, args?:string[], settings?:object) => runOrThrow(program, toArgs(args), settings),
			execSync: (command:string, settings?:object) => runOrThrow(command, [], settings),
			fork: (file:string) => start('node', [file], null),
			spawn: (program:string, args?:string[]) => start(program, toArgs(args), null),
			spawnSync: (program:string, args?:string[]) => ({...runNow(program, toArgs(args)), stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), signal: null})
		},
		crypto: {
			randomBytes: (size:number) => Buffer.from(crypto.getRandomValues(new Uint8Array(size))),
			randomInt: (from:number, to?:number) => to === undefined ? Math.floor(Math.random() * from) : from + Math.floor(Math.random() * (to - from)),
			randomUUID: () => crypto.randomUUID(),
			webcrypto: crypto
		},
		events,
		fs,
		'fs/promises': promises,
		http: {get: failingRequest, request: failingRequest},
		https: {get: failingRequest, request: failingRequest},
		os: {
			EOL: '\n',
			arch: () => 'arm64',
			cpus: () => [],
			endianness: () => 'LE',
			freemem: () => 0,
			homedir: () => options.userData,
			hostname: () => 'shadow-code',
			platform: () => getPlatform(options.platform),
			release: () => '',
			tmpdir: () =>
			{
				if (!exists(temporary))
					makeFolder(temporary);

				return temporary;
			},
			totalmem: () => 0,
			type: () => options.platform,
			userInfo: () => ({username: 'user', homedir: options.userData})
		},
		path: Object.assign(Object.create(path), {posix, win32}),
		process,
		timers: {setTimeout: setTimeout.bind(self), clearTimeout: clearTimeout.bind(self), setInterval: setInterval.bind(self), clearInterval: clearInterval.bind(self), setImmediate: (run:Anything, ...args:unknown[]) => setTimeout(run, 0, ...args)},
		url: {URL, URLSearchParams, fileURLToPath: (address:string | URL) => decodeURIComponent(new URL(address).pathname), pathToFileURL: (name:string) => new URL(`file://${encodeURI(name)}`)},
		util: {
			TextDecoder, TextEncoder, format,
			inherits: (child:Anything, parent:Anything) => Object.setPrototypeOf(child.prototype, parent.prototype),
			inspect: (value:unknown) => format(value),
			isDeepStrictEqual: (a:unknown, b:unknown) => JSON.stringify(a) === JSON.stringify(b),
			promisify: (run:Anything) => (...args:unknown[]) => new Promise((resolve, reject) => run(...args, (error:unknown, result:unknown, errors:unknown) =>
				error ? reject(error) : resolve(run === (modules['child_process'] as Record<string, unknown>)['exec'] || run === (modules['child_process'] as Record<string, unknown>)['execFile'] ? {stdout: result, stderr: errors} : result)))
		}
	};

	return {
		process,
		require(name)
		{
			const short:string = name.replace(/^node:/, '');
			if (MODULES.includes(short))
				return modules[short];

			throw createError('MODULE_NOT_FOUND', `Shadow Code doesn't have "${name}" for extensions`);
		}
	};
}
