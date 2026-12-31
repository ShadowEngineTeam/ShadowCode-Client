import { posix, win32 } from '@codingame/monaco-vscode-api/vscode/vs/base/common/path';
import { Buffer } from 'buffer/';
import punycode from 'punycode/';
import decoder from 'string_decoder/';
import util from 'util/';
import type { SyncRequest } from '../bridge/syncRequest';
import { createChildren, EXECUTABLE, type SoundPlayer, toMessage, VERSION } from './children';
import { createCompression } from './compression';
import { createError } from './errors';
import { createFileSystem, type ExtensionFiles, type FileSystem } from './fileSystem';
import { createCrypto } from './hashes';
import type { NodeOptions } from './channel';
import type { ProgramSettings } from './programs';
import { createRealPrograms } from './realPrograms';
import stream, { consumers, EventEmitter, web } from './streams';
import { createWeb } from './web';

type Anything = (...args:any[])=>any;

export interface NodeSettings
{
	program:ProgramSettings;
	request:SyncRequest;
	files:ExtensionFiles;
	sounds:SoundPlayer;
	notice(text:string):void;
	log(text:string):void;
	/**
	 * For programs, extensions themselves don't have a process of their own.
	 */
	host?:ProgramHost;
}

export interface ProgramHost
{
	send(message:unknown):void;
	write(stream:'stdout' | 'stderr', data:Uint8Array):void;
	exit(code:number):void;
}

export interface NodeModules
{
	process:any;
	fs:FileSystem;
	globals:Record<string, unknown>;
	require(name:string):unknown;
	/**
	 * Set once there is a loader, for createRequire.
	 */
	setLoader(createRequire:(path:string)=>unknown):void;
}

const nothing = ():void => {};

/**
 * Without programs also on Windows, extensions write scripts for PowerShell there to play a sound.
 */
const getPlatform = ({platform, environment}:NodeOptions):string => platform === 'Mac' ? 'darwin' : platform === 'Windows' && environment ? 'win32' : 'linux';

const SIGNALS:Record<string, number> = {SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15};

/**
 * A part of Node for extensions. What needs a real one fails like it does when there's no permission or no program.
 */
export function createModules({program, request, files, sounds, notice, log, host}:NodeSettings):NodeModules
{
	const {options}:ProgramSettings = program;
	const path:typeof posix = options.platform === 'Windows' ? win32 : posix;
	const temporary:string = `${options.userData}/tmp`;
	const platform:string = getPlatform(options);
	let folder:string = program.folder;

	function resolve(text:string, from:string = folder):string
	{
		// The path of the extension always has /
		const own:string = posix.normalize(text.replaceAll('\\', '/'));
		if (own === files.path || own.startsWith(`${files.path}/`))
			return own.replace(/(.)\/$/, '$1');

		return from.startsWith(files.path) && !path.isAbsolute(text) ? posix.resolve(from, own) : path.resolve(from, text);
	}

	const fs:FileSystem = createFileSystem(request, files, resolve, stream);
	// Nothing could answer when Git asks in a terminal
	const defaults:Record<string, string> = options.environment ? {...options.environment, GIT_TERMINAL_PROMPT: '0'} : {HOME: options.userData, USERPROFILE: options.userData, PATH: '/usr/bin', LANG: 'en_US.UTF-8', TMPDIR: temporary};
	const env:Record<string, string> = platform === 'win32' ? ignoreCase({...defaults, ...program.env}) : {...defaults, ...program.env};
	const {disk}:ExtensionFiles = files;
	const {childProcess, Thread} = createChildren({
		options, sounds, notice, env, resolve,
		extension: program.extension,
		programs: options.environment ? createRealPrograms(options, request) : null,
		toReal: (text) => disk === null ? text : [files.path, files.path.replaceAll('/', '\\')].reduce((real, own) => real.replaceAll(own, disk), text),
		exists: fs.exists,
		read: fs.read,
		getFolder: () => folder
	}, stream);

	const createOutput = (name:'stdout' | 'stderr', fd:number):any => Object.assign(new stream.Writable({
		decodeStrings: false,
		write(part:string | Uint8Array, _:string, done:()=>void)
		{
			const data:Buffer = Buffer.from(part as string);
			if (host)
				host.write(name, new Uint8Array(data));
			else
				log(data.toString().trimEnd());
			done();
		}
	}), {fd, isTTY: false, columns: 80, rows: 24, getColorDepth: () => 1, hasColors: () => false});
	const hrtime = (before?:[number, number]):[number, number] =>
	{
		const now:number = performance.now();
		const time:[number, number] = [Math.floor(now / 1000), Math.floor(now % 1000 * 1e6)];

		return !before ? time : time[1] < before[1] ? [time[0] - before[0] - 1, time[1] - before[1] + 1e9] : [time[0] - before[0], time[1] - before[1]];
	};

	const process:any = Object.assign(new EventEmitter(), {
		abort: () => process.exit(1),
		arch: 'arm64',
		argv: [EXECUTABLE, ...(host ? [program.script, ...program.args] : [])],
		argv0: 'node',
		binding: () => ({}),
		chdir: (name:string) => folder = resolve(name),
		config: {variables: {}, target_defaults: {}},
		connected: host !== undefined && !program.thread,
		constrainedMemory: () => 0,
		cpuUsage: () => ({user: 0, system: 0}),
		cwd: () => folder,
		disconnect: nothing,
		emitWarning: (warning:unknown) => log(String(warning)),
		env,
		execArgv: [],
		execPath: EXECUTABLE,
		exit: (code?:number) =>
		{
			process.emit('exit', code ?? process.exitCode ?? 0);
			host?.exit(code ?? process.exitCode ?? 0);
		},
		exitCode: undefined,
		features: {},
		getBuiltinModule: (name:string) => find(name),
		getegid: () => 1000, geteuid: () => 1000, getgid: () => 1000, getgroups: () => [], getuid: () => 1000,
		hrtime: Object.assign(hrtime, {bigint: () => BigInt(Math.floor(performance.now() * 1e6))}),
		// Used to ask if whoever started it is still there
		kill: () => true,
		memoryUsage: Object.assign(() => ({rss: 1e8, heapTotal: 1e8, heapUsed: 5e7, external: 0, arrayBuffers: 0}), {rss: () => 1e8}),
		nextTick: (run:Anything, ...args:unknown[]) => queueMicrotask(() => run(...args)),
		pid: Math.floor(Math.random() * 30000) + 1000,
		platform,
		ppid: 1,
		release: {name: 'node'},
		report: {},
		resourceUsage: () => ({}),
		send: host && !program.thread ? (message:unknown, ...all:any[]) =>
		{
			host.send(toMessage(message));
			const callback:unknown = all.at(-1);
			if (typeof callback === 'function')
				queueMicrotask(() => callback(null));

			return true;
		} : undefined,
		setUncaughtExceptionCaptureCallback: nothing,
		stderr: createOutput('stderr', 2),
		stdin: Object.assign(new stream.Readable({read: nothing}), {fd: 0, isTTY: false, setRawMode: nothing, ref: nothing, unref: nothing}),
		stdout: createOutput('stdout', 1),
		title: 'node',
		umask: () => 0o22,
		uptime: () => performance.now() / 1000,
		version: `v${VERSION}`,
		versions: {node: VERSION, v8: '12.4.254.14', uv: '1.48.0', modules: '127'}
	});

	/**
	 * For everything that connects to somewhere, or waits for connections.
	 */
	function createMissing(name:string, more:Record<string, unknown> = {}):Record<string, unknown>
	{
		class Socket extends stream.Duplex
		{
			public constructor()
			{
				super({read: nothing, write: (_:unknown, __:unknown, done:Anything) => done()});
			}

			public connect():this
			{
				return this.fail();
			}

			public listen():this
			{
				return this.fail();
			}

			public bind():this
			{
				return this.fail();
			}

			public fail():this
			{
				notice('It wanted to make a connection that isn\'t possible here, so a part of it won\'t work.');
				setTimeout(() => (this as any).emit('error', createError('EACCES', `${name} isn't available in Shadow Code`)));

				return this;
			}

			public setTimeout():this { return this; }

			public setNoDelay():this { return this; }

			public setKeepAlive():this { return this; }

			public address():object { return {}; }

			public close(done?:Anything):this
			{
				done?.();

				return this;
			}

			public ref():this { return this; }

			public unref():this { return this; }
		}
		const start = ():Socket => new Socket().fail();

		return {Socket, Server: Socket, connect: start, createConnection: start, createServer: () => new Socket(), createSocket: () => new Socket(), ...more};
	}

	const isIPv4 = (text:string):boolean => /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.|$)){4}$/.test(text);
	const isIPv6 = (text:string):boolean => /^[\da-f:.]*:[\da-f:.]*$/i.test(text) && text.includes(':');
	const later = (run:Anything):Anything => (...args:any[]) => Promise.resolve().then(() => run(...args));
	const failLookup = (...all:any[]):void => queueMicrotask(() => all.at(-1)?.(createError('ENOTFOUND', `getaddrinfo ENOTFOUND ${all[0]}`)));

	class AsyncLocalStorage
	{
		private value:unknown;

		public static bind = (run:Anything):Anything => run;

		public static snapshot = () => (run:Anything, ...args:unknown[]):unknown => run(...args);

		public run(value:unknown, run:Anything, ...args:unknown[]):unknown
		{
			const before:unknown = this.value;
			this.value = value;
			const result:any = run(...args);
			// shortcut: only one runs at a time, two at once need the browsers' AsyncContext
			if (typeof result?.finally === 'function')
				return result.finally(() => this.value = before);
			this.value = before;

			return result;
		}

		public exit(run:Anything, ...args:unknown[]):unknown
		{
			return this.run(undefined, run, ...args);
		}

		public getStore():unknown
		{
			return this.value;
		}

		public enterWith(value:unknown):void
		{
			this.value = value;
		}

		public disable():void
		{
			this.value = undefined;
		}
	}

	class AsyncResource
	{
		public static bind = (run:Anything):Anything => run;

		public bind(run:Anything):Anything
		{
			return run;
		}

		public runInAsyncScope(run:Anything, self?:unknown, ...args:unknown[]):unknown
		{
			return run.apply(self, args);
		}

		public emitDestroy():this
		{
			return this;
		}

		public asyncId():number
		{
			return 1;
		}

		public triggerAsyncId():number
		{
			return 0;
		}
	}

	class Channel
	{
		private readonly listeners:Set<Anything> = new Set();

		public constructor(public readonly name:string) {}

		public get hasSubscribers():boolean
		{
			return this.listeners.size > 0;
		}

		public subscribe(listener:Anything):void
		{
			this.listeners.add(listener);
		}

		public unsubscribe(listener:Anything):boolean
		{
			return this.listeners.delete(listener);
		}

		public publish(message:unknown):void
		{
			this.listeners.forEach((listener) => listener(message, this.name));
		}
	}
	const channels:Map<string, Channel> = new Map();
	const getChannel = (name:string):Channel => channels.get(name) ?? channels.set(name, new Channel(name)).get(name)!;

	/**
	 * Reads something line by line.
	 */
	class Interface extends EventEmitter
	{
		public closed:boolean = false;
		public line:string = '';
		private rest:string = '';
		private readonly waiting:string[] = [];

		public constructor(private readonly settings:{ input?:any; output?:any })
		{
			super();

			const input:any = settings.input;
			input?.on('data', (data:unknown) =>
			{
				const lines:string[] = (this.rest + String(data)).split(/\r?\n/);
				this.rest = lines.pop()!;
				lines.forEach((line) => this.emit('line', line));
			});
			input?.on('end', () =>
			{
				if (this.rest)
					this.emit('line', this.rest);
				this.close();
			});
		}

		public question(text:string, ...all:any[]):void
		{
			this.settings.output?.write(text);
			this.once('line', all.at(-1));
		}

		public close():void
		{
			if (this.closed)
				return;

			this.closed = true;
			this.emit('close');
		}

		public setPrompt():void {}

		public prompt():void {}

		public write():void {}

		public pause():this { return this; }

		public resume():this { return this; }

		public async *[Symbol.asyncIterator]():AsyncGenerator<string>
		{
			let wake:()=>void = nothing;
			this.on('line', (line) =>
			{
				this.waiting.push(line);
				wake();
			});
			this.on('close', () => wake());
			while (true)
			{
				if (this.waiting.length > 0)
					yield this.waiting.shift()!;
				else if (this.closed)
					return;
				else
					await new Promise<void>((resolve) => wake = resolve);
			}
		}
	}

	const inspect:Anything = util['inspect'];
	const format:Anything = util['format'];
	const allUtil:Record<string, unknown> = {
		...util,
		TextDecoder, TextEncoder,
		aborted: (signal:AbortSignal) => new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve())),
		callbackify: (run:Anything) => (...all:any[]) => void run(...all.slice(0, -1)).then((result:unknown) => all.at(-1)(null, result), all.at(-1)),
		debuglog: () => Object.assign(nothing, {enabled: false}),
		debug: () => Object.assign(nothing, {enabled: false}),
		deprecate: (run:unknown) => run,
		formatWithOptions: (_:unknown, ...args:unknown[]) => format(...args),
		getSystemErrorName: () => 'UNKNOWN',
		isDeepStrictEqual: (a:unknown, b:unknown) => inspect(a, {depth: null}) === inspect(b, {depth: null}),
		stripVTControlCharacters: (text:string) => text.replace(/\u001b\[[\d;?]*[A-Za-z]/g, ''),
		styleText: (_:unknown, text:string) => text,
		toUSVString: (text:string) => text
	};
	allUtil['promisify'] = Object.assign((run:any) =>
	{
		const known:Record<string, any> = childProcess as Record<string, any>;
		if (run === known['exec'] || run === known['execFile'])
			return (...args:unknown[]) => new Promise((resolve, reject) => run(...args, (error:any, stdout:unknown, stderr:unknown) => error ? reject(Object.assign(error, {stdout, stderr})) : resolve({stdout, stderr})));
		if (run === fs.fs['exists'])
			return async (name:string) => fs.exists(name);

		return util['promisify'](run);
	}, util['promisify']);

	const equal = (a:unknown, b:unknown):boolean => Object.is(a, b);
	const deepEqual = allUtil['isDeepStrictEqual'] as (a:unknown, b:unknown)=>boolean;
	class AssertionError extends Error
	{
		public readonly code:string = 'ERR_ASSERTION';
		public override readonly name:string = 'AssertionError';
	}
	const fail = (message?:unknown):never =>
	{
		throw message instanceof Error ? message : new AssertionError(String(message ?? 'Assertion failed'));
	};
	const check = (value:unknown, message?:unknown):void =>
	{
		if (!value)
			fail(message);
	};
	const throws = (run:Anything, ...all:unknown[]):void =>
	{
		try
		{
			run();
		}
		catch
		{
			return;
		}
		fail(all.at(-1) ?? 'Missing expected exception');
	};
	const assert:any = Object.assign(check, {
		AssertionError, fail, throws, ok: check,
		equal: (a:unknown, b:unknown, message?:unknown) => check(a == b, message ?? `${inspect(a)} == ${inspect(b)}`),
		notEqual: (a:unknown, b:unknown, message?:unknown) => check(a != b, message),
		strictEqual: (a:unknown, b:unknown, message?:unknown) => check(equal(a, b), message ?? `${inspect(a)} !== ${inspect(b)}`),
		notStrictEqual: (a:unknown, b:unknown, message?:unknown) => check(!equal(a, b), message),
		deepEqual: (a:unknown, b:unknown, message?:unknown) => check(deepEqual(a, b), message ?? 'Expected values to be deeply equal'),
		deepStrictEqual: (a:unknown, b:unknown, message?:unknown) => check(deepEqual(a, b), message ?? 'Expected values to be deeply equal'),
		notDeepStrictEqual: (a:unknown, b:unknown, message?:unknown) => check(!deepEqual(a, b), message),
		notDeepEqual: (a:unknown, b:unknown, message?:unknown) => check(!deepEqual(a, b), message),
		doesNotThrow: (run:Anything) => run(),
		ifError: (value:unknown) => value === null || value === undefined ? undefined : fail(value),
		match: (text:string, pattern:RegExp, message?:unknown) => check(pattern.test(text), message),
		rejects: async (run:any) =>
		{
			try
			{
				await (typeof run === 'function' ? run() : run);
			}
			catch
			{
				return;
			}
			fail('Missing expected rejection');
		}
	});
	assert.strict = assert;

	const parseQuery = (text:string = ''):Record<string, string | string[]> =>
	{
		const found:Record<string, string | string[]> = {};
		for (const [name, value] of new URLSearchParams(text))
			found[name] = Object.hasOwn(found, name) ? [found[name]!, value].flat() : value;

		return found;
	};
	const stringifyQuery = (query:Record<string, unknown> = {}):string => Object.entries(query).flatMap(([name, value]) => [value].flat().map((entry) => `${encodeURIComponent(name)}=${encodeURIComponent(String(entry ?? ''))}`)).join('&');
	const parseURL = (text:string, hasQuery:boolean = false):object =>
	{
		const [, protocol = null, slashes, auth = null, host = null, pathname = null, search = null, hash = null] = /^([a-z][\w+.-]*:)?(\/\/)?(?:([^/?#@]*)@)?([^/?#]*)?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(text) ?? [];
		// Without // it's all a path
		const hasHost:boolean = slashes !== undefined;
		const [, hostname = null, port = null] = hasHost && host ? /^(.*?)(?::(\d+))?$/.exec(host)! : [];
		const whole:string | null = (hasHost ? pathname || (protocol ? '/' : null) : `${host ?? ''}${pathname ?? ''}`) || null;

		return {protocol, slashes: hasHost || null, auth, host: hasHost ? host : null, port, hostname, hash, search, query: hasQuery ? parseQuery(search?.slice(1)) : search?.slice(1) ?? null, pathname: whole, path: whole || search ? `${whole ?? ''}${search ?? ''}` : null, href: text};
	};
	const formatURL = (from:any):string => from instanceof URL ? from.href : typeof from === 'string' ? from
		: `${from.protocol ? `${from.protocol.replace(/:?$/, ':')}` : ''}${from.slashes || /^(https?|ftp|file)/.test(from.protocol ?? '') ? '//' : ''}${from.auth ? `${from.auth}@` : ''}${from.host ?? `${from.hostname ?? ''}${from.port ? `:${from.port}` : ''}`}${from.pathname ?? ''}${from.search ?? (from.query && typeof from.query === 'object' ? `?${stringifyQuery(from.query)}` : '')}${from.hash ?? ''}`;

	const timers:Record<string, unknown> = {
		setTimeout: self.setTimeout.bind(self), clearTimeout: self.clearTimeout.bind(self), setInterval: self.setInterval.bind(self), clearInterval: self.clearInterval.bind(self),
		setImmediate: (run:Anything, ...args:unknown[]) => new Timer(self.setTimeout(run, 0, ...args)),
		clearImmediate: (timer:unknown) => self.clearTimeout(Number(timer))
	};
	timers['setTimeout'] = (run:Anything, time?:number, ...args:unknown[]) => new Timer(self.setTimeout(run, time, ...args));
	timers['setInterval'] = (run:Anything, time?:number, ...args:unknown[]) => new Timer(self.setInterval(run, time, ...args));
	timers['clearTimeout'] = timers['clearInterval'] = timers['clearImmediate'] = (timer:unknown) => timer === undefined || timer === null ? undefined : self.clearTimeout(Number(timer));
	const wait = (time?:number, value?:unknown):Promise<unknown> => new Promise((resolve) => self.setTimeout(resolve, time, value));
	const timersPromises:object = {setTimeout: wait, setImmediate: (value:unknown) => wait(0, value), setInterval: async function*(time:number, value:unknown) { while (true) yield await wait(time, value); }, scheduler: {wait, yield: () => wait(0)}};

	class Script
	{
		public constructor(private readonly code:string) {}

		public runInThisContext():unknown
		{
			return (0, eval)(this.code);
		}

		public runInContext(context:object):unknown
		{
			return new Function('context', 'code', 'with (context) { return eval(code); }')(context, this.code);
		}

		public runInNewContext(context:object = {}):unknown
		{
			return this.runInContext(context);
		}
	}

	const parentPort:any = host && program.thread ? Object.assign(new EventEmitter(), {postMessage: (message:unknown) => host.send(message), close: () => host.exit(0), ref: nothing, unref: nothing, start: nothing}) : null;
	// Compiled TypeScript copies what modules have, that leaves out what they only inherit
	const pathModule:typeof posix = {...path, posix, win32};
	const osModule:object = {
		EOL: '\n',
		arch: () => 'arm64',
		availableParallelism: () => navigator.hardwareConcurrency,
		constants: {signals: SIGNALS, errno: {}, priority: {}},
		cpus: () => Array.from({length: navigator.hardwareConcurrency}, () => ({model: '', speed: 0, times: {user: 0, nice: 0, sys: 0, idle: 0, irq: 0}})),
		devNull: '/dev/null',
		endianness: () => 'LE',
		freemem: () => 2e9,
		getPriority: () => 0,
		homedir: () => options.userData,
		hostname: () => 'shadow-code',
		loadavg: () => [0, 0, 0],
		machine: () => 'aarch64',
		networkInterfaces: () => ({}),
		platform: () => platform,
		release: () => '6.0.0',
		setPriority: nothing,
		tmpdir: () =>
		{
			if (!fs.exists(temporary))
				(fs.fs['mkdirSync'] as Anything)(temporary, {recursive: true});

			return temporary;
		},
		totalmem: () => 4e9,
		type: () => ({darwin: 'Darwin', win32: 'Windows_NT'})[platform] ?? 'Linux',
		uptime: () => performance.now() / 1000,
		userInfo: () => ({username: 'user', uid: 1000, gid: 1000, shell: null, homedir: options.userData}),
		version: () => ''
	};
	const v8:object = {
		deserialize: (data:Uint8Array) => JSON.parse(new TextDecoder().decode(data)),
		getHeapStatistics: () => ({heap_size_limit: 2e9, total_heap_size: 1e8, used_heap_size: 5e7, total_available_size: 2e9}),
		serialize: (value:unknown) => Buffer.from(JSON.stringify(value)),
		setFlagsFromString: nothing
	};
	let createRequire:(path:string)=>unknown = () => find;
	class Module
	{
		public static builtinModules:string[] = [];

		public static createRequire = (from:string | URL):unknown => createRequire(from instanceof URL || String(from).startsWith('file:') ? decodeURIComponent(new URL(from).pathname) : from);

		public static isBuiltin = (name:string):boolean => Object.hasOwn(modules, name.replace(/^node:/, ''));

		public static _extensions:object = {'.js': nothing, '.json': nothing, '.node': nothing};

		public static _cache:object = {};

		public static _resolveFilename = (name:string):string => name;

		public static _load = (name:string):unknown => find(name);

		public static wrap = (code:string):string => `(function (exports, require, module, __filename, __dirname) { ${code}\n});`;

		public static Module:typeof Module = Module;
	}

	const dns:Record<string, unknown> = {lookup: failLookup, resolve: failLookup, resolve4: failLookup, resolve6: failLookup, setDefaultResultOrder: nothing, getServers: () => []};
	dns['promises'] = Object.fromEntries(['lookup', 'resolve', 'resolve4', 'resolve6'].map((name) => [name, later((host:string) =>
	{
		throw createError('ENOTFOUND', `getaddrinfo ENOTFOUND ${host}`);
	})]));
	const {createServer, Server}:Record<string, unknown> = createMissing('http');

	const modules:Record<string, unknown> = {
		assert,
		'assert/strict': assert,
		async_hooks: {AsyncLocalStorage, AsyncResource, createHook: () => ({enable: nothing, disable: nothing}), executionAsyncId: () => 1, triggerAsyncId: () => 0, executionAsyncResource: () => ({})},
		buffer: {Buffer, Blob, File: globalThis.File, SlowBuffer: Buffer, atob, btoa, constants: {MAX_LENGTH: 2 ** 31, MAX_STRING_LENGTH: 2 ** 29}, kMaxLength: 2 ** 31, isUtf8: () => true, isAscii: (data:Uint8Array) => data.every((value) => value < 128)},
		child_process: childProcess,
		cluster: {isMaster: true, isPrimary: true, isWorker: false, workers: {}, on: nothing, fork: nothing},
		console: {...console, Console: class Console { public constructor() { return {...console}; } }},
		constants: {...fs.fs['constants'] as object, ...SIGNALS},
		crypto: createCrypto(stream),
		dgram: createMissing('dgram'),
		diagnostics_channel: {Channel, channel: getChannel, hasSubscribers: (name:string) => getChannel(name).hasSubscribers, subscribe: (name:string, listener:Anything) => getChannel(name).subscribe(listener), unsubscribe: (name:string, listener:Anything) => getChannel(name).unsubscribe(listener), tracingChannel: (name:string) => Object.fromEntries(['start', 'end', 'asyncStart', 'asyncEnd', 'error'].map((part) => [part, getChannel(`tracing:${name}:${part}`)]))},
		dns,
		'dns/promises': dns['promises'],
		domain: {create: () => Object.assign(new EventEmitter(), {run: (run:Anything) => run(), add: nothing, remove: nothing, bind: (run:Anything) => run, enter: nothing, exit: nothing, dispose: nothing})},
		events: Object.assign(EventEmitter, {EventEmitter, setMaxListeners: nothing, getEventListeners: () => [], errorMonitor: Symbol('events.errorMonitor'), captureRejectionSymbol: Symbol.for('nodejs.rejection')}),
		fs: fs.fs,
		'fs/promises': fs.fs['promises'],
		http: {...createWeb('http', stream, notice), createServer, Server},
		http2: createMissing('http2', {constants: {}, getDefaultSettings: () => ({})}),
		https: {...createWeb('https', stream, notice), createServer, Server},
		inspector: {url: () => undefined, open: nothing, close: nothing, Session: class Session extends EventEmitter { public connect():void {} public post():void {} public disconnect():void {} }},
		module: Module,
		net: createMissing('net', {isIP: (text:string) => isIPv4(text) ? 4 : isIPv6(text) ? 6 : 0, isIPv4, isIPv6, BlockList: class BlockList {}, getDefaultAutoSelectFamily: () => true, setDefaultAutoSelectFamily: nothing}),
		os: osModule,
		path: pathModule,
		'path/posix': posix,
		'path/win32': win32,
		perf_hooks: {performance, PerformanceObserver: globalThis.PerformanceObserver, PerformanceEntry: globalThis.PerformanceEntry, constants: {}, monitorEventLoopDelay: () => ({enable: nothing, disable: nothing, reset: nothing, percentile: () => 0, min: 0, max: 0, mean: 0})},
		process,
		punycode,
		querystring: {decode: parseQuery, encode: stringifyQuery, escape: encodeURIComponent, parse: parseQuery, stringify: stringifyQuery, unescape: decodeURIComponent},
		readline: {Interface, createInterface: (first:any, output?:any) => new Interface(first?.input || first?.output ? first : {input: first, output}), clearLine: () => true, clearScreenDown: () => true, cursorTo: () => true, moveCursor: () => true, emitKeypressEvents: nothing},
		'readline/promises': {Interface, createInterface: (settings:any) => Object.assign(new Interface(settings), {question: (text:string) => new Promise((resolve) => Interface.prototype.question.call(new Interface(settings), text, resolve))})},
		repl: {start: nothing},
		stream,
		'stream/consumers': consumers,
		'stream/promises': (stream as any).promises,
		'stream/web': web,
		string_decoder: decoder,
		sys: allUtil,
		timers: {...timers, promises: timersPromises},
		'timers/promises': timersPromises,
		tls: createMissing('tls', {TLSSocket: class TLSSocket {}, checkServerIdentity: nothing, createSecureContext: () => ({}), rootCertificates: [], DEFAULT_MIN_VERSION: 'TLSv1.2', DEFAULT_MAX_VERSION: 'TLSv1.3'}),
		tty: {isatty: () => false, ReadStream: class ReadStream {}, WriteStream: class WriteStream {}},
		url: {URL, URLSearchParams, Url: class Url {}, domainToASCII: (text:string) => new URL(`http://${text}`).hostname, domainToUnicode: (text:string) => text, fileURLToPath: (address:string | URL) => decodeURIComponent(new URL(address).pathname), format: formatURL, parse: parseURL, pathToFileURL: (name:string) => new URL(`file://${encodeURI(name).replace(/[?#]/g, encodeURIComponent)}`), resolve: (from:string, to:string) => new URL(to, new URL(from, 'resolve://')).href.replace('resolve://', '')},
		util: allUtil,
		'util/types': util['types'],
		v8,
		vm: {Script, createContext: (context:object = {}) => context, isContext: () => true, runInThisContext: (code:string) => new Script(code).runInThisContext(), runInContext: (code:string, context:object) => new Script(code).runInContext(context), runInNewContext: (code:string, context:object) => new Script(code).runInNewContext(context), compileFunction: (code:string, params:string[] = []) => new Function(...params, code)},
		wasi: {},
		worker_threads: {Worker: Thread, isMainThread: !program.thread, parentPort, workerData: program.thread?.data ?? null, threadId: program.thread ? 1 : 0, resourceLimits: {}, SHARE_ENV: Symbol('SHARE_ENV'), MessageChannel, MessagePort, BroadcastChannel: globalThis.BroadcastChannel, markAsUntransferable: nothing, receiveMessageOnPort: () => undefined, setEnvironmentData: nothing, getEnvironmentData: () => undefined},
		zlib: createCompression(stream)
	};
	Module.builtinModules = Object.keys(modules);

	function find(name:string):unknown
	{
		const short:string = name.replace(/^node:/, '').replace(/\/$/, '');
		if (Object.hasOwn(modules, short))
			return modules[short];

		throw createError('MODULE_NOT_FOUND', `Cannot find module '${name}'`);
	}

	return {
		process,
		fs,
		require: find,
		globals: {process, Buffer, global: self, ...timers},
		setLoader: (create) => createRequire = create
	};
}

/**
 * Windows doesn't care how the names of variables are written.
 */
function ignoreCase(variables:Record<string, string>):Record<string, string>
{
	const find = (name:string | symbol):string | symbol => typeof name !== 'string' || Object.hasOwn(variables, name) ? name : Object.keys(variables).find((other) => other.toLowerCase() === name.toLowerCase()) ?? name;

	return new Proxy(variables, {
		get: (target, name) => Reflect.get(target, find(name)),
		set: (target, name, value) => Reflect.set(target, find(name), value),
		has: (target, name) => Reflect.has(target, find(name)),
		deleteProperty: (target, name) => Reflect.deleteProperty(target, find(name))
	});
}

/**
 * Node's timers are objects, extensions ask them not to keep the program open.
 */
class Timer
{
	public constructor(private readonly id:number) {}

	public ref():this { return this; }

	public unref():this { return this; }

	public hasRef():boolean { return true; }

	public refresh():this { return this; }

	public close():void
	{
		self.clearTimeout(this.id);
	}

	public [Symbol.toPrimitive]():number
	{
		return this.id;
	}
}
