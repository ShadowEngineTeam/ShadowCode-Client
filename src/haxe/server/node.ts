import { posix, win32 } from '@codingame/monaco-vscode-api/vscode/vs/base/common/path';
import { Buffer } from 'buffer/';
import { Bridge, BridgeError } from '../../bridge/bridge';
import { unpackFrame } from '../../bridge/frames';
import type { DirectoryEntry, FileInfo, Method, Requests, ResponseMessage, RunResult } from '../../bridge/protocol';

/**
 * What the worker needs to know to reach the app.
 */
export interface ServerOptions
{
	socketUrl:string;
	requestUrl:string;
	platform:string;
	root:string;
}

type Listener = (...args:any[])=>void;

class Emitter
{
	private listeners:Map<string, Listener[]> = new Map();

	public on(event:string, listener:Listener):this
	{
		this.listeners.set(event, [...this.listeners.get(event) ?? [], listener]);

		return this;
	}

	public emit(event:string, ...args:unknown[]):void
	{
		this.listeners.get(event)?.forEach((listener) => listener(...args));
	}

	public removeAllListeners():void
	{
		this.listeners.clear();
	}
}

/**
 * A Haxe process that runs in the app.
 */
class HaxeProcess extends Emitter
{
	public readonly stdout:Emitter = new Emitter();
	public readonly stderr:Emitter = new Emitter();
	public readonly stdin:object = {write: (data:Uint8Array) => this.send(() => this.bridge.request('haxe.write', {id: this.id}, data))};

	/**
	 * Random, so a restarted server never takes the end of an older process for its own.
	 */
	private readonly id:number = crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;
	private last:Promise<unknown> = Promise.resolve();

	public constructor(private readonly bridge:Bridge, args:string[])
	{
		super();

		const stops:(()=>void)[] = [
			bridge.onEvent('haxe.output', ({id, stream}, body) =>
			{
				if (id === this.id)
					this[stream].emit('data', Buffer.from(body!));
			}),
			bridge.onEvent('haxe.exit', ({id, code}) =>
			{
				if (id === this.id)
					this.emit('exit', code, null);
			}),
			// Whatever it said while disconnected is gone, so it can't be used anymore
			bridge.onStateChange((state) =>
			{
				if (state === 'connected')
					this.emit('exit', 1, null);
			})
		];
		this.on('exit', () => stops.forEach((stop) => stop()));

		this.send(() => bridge.request('haxe.start', {id: this.id, args})).catch(() => this.emit('exit', 1, null));
	}

	public kill():void
	{
		this.send(() => this.bridge.request('haxe.stop', {id: this.id}));
	}

	/**
	 * One at a time, the app could mix up their order otherwise.
	 */
	private send(request:()=>Promise<null>):Promise<null>
	{
		const sent:Promise<null> = this.last.then(request);
		this.last = sent.catch(() => {});

		return sent;
	}
}

/**
 * The parts of Node the language server uses.
 */
export interface Node
{
	process:object;
	stdin:Emitter;
	require(name:string):unknown;
}

export async function createNode(options:ServerOptions, onOutput:(data:Uint8Array)=>void):Promise<Node>
{
	const bridge:Bridge = new Bridge(options.socketUrl);
	bridge.connect();
	await bridge.request('app.info');

	/**
	 * Waits for the answer, since the server expects files to be read right away.
	 */
	function request<M extends Method>(method:M, params:Requests[M]['params']):Requests[M]['result']
	{
		const http:XMLHttpRequest = new XMLHttpRequest();
		http.open('POST', options.requestUrl, false);
		http.responseType = 'arraybuffer';
		http.send(JSON.stringify({id: 0, method, params}));

		if (http.getResponseHeader('Content-Type') !== 'application/json')
			return unpackFrame(http.response).body as Requests[M]['result'];

		const response:ResponseMessage = JSON.parse(new TextDecoder().decode(http.response));
		if (response.error)
			throw new BridgeError(response.error.code, response.error.message);

		return response.result as Requests[M]['result'];
	}

	function stat(path:string):object
	{
		const info:FileInfo = request('fs.stat', {path});

		return {
			size: info.size,
			mtime: new Date(info.mtime),
			isDirectory: () => info.type === 'directory',
			isFile: () => info.type === 'file'
		};
	}

	function exists(path:string):boolean
	{
		try
		{
			request('fs.stat', {path});

			return true;
		}
		catch
		{
			return false;
		}
	}

	function readFile(path:string, encoding?:string | { encoding?:string }):Buffer | string
	{
		const content:Buffer = Buffer.from(request('fs.readFile', {path}));
		const name:string | undefined = typeof encoding === 'string' ? encoding : encoding?.encoding;

		return name ? content.toString('utf8') : content;
	}

	function runNow(program:string, args:string[]):object
	{
		try
		{
			const result:RunResult = request('haxe.run', {program, args});

			return {status: result.code, stdout: Buffer.from(result.output), stderr: Buffer.from(result.errors)};
		}
		catch
		{
			return {error: new Error('ENOENT')};
		}
	}

	function run(command:string, _:object, callback:(error:unknown, output:string, errors:string)=>void):void
	{
		const [program, ...args]:string[] = command.replaceAll('"', '').split(' ');
		bridge.request('haxe.run', {program: program!, args}).then(
			(result) => callback(null, result.output, result.errors),
			(error) => callback(error, '', '')
		);
	}

	const path:typeof posix = options.platform === 'Windows' ? win32 : posix;
	const modules:Record<string, unknown> = {
		buffer: {Buffer},
		child_process: {
			exec: run,
			spawn: (_:string, args:string[]) => new HaxeProcess(bridge, args),
			spawnSync: runNow
		},
		fs: {
			accessSync: stat,
			existsSync: exists,
			lstatSync: stat,
			statSync: stat,
			readdirSync: (path:string) => request('fs.readDir', {path}).map((entry:DirectoryEntry) => entry.name),
			readFileSync: readFile
		},
		// Only used for sockets, which are turned off
		net: {},
		path: {
			dirname: path.dirname,
			resolve: (...parts:string[]) => path.resolve(options.root, ...parts)
		}
	};

	const stdin:Emitter = new Emitter();
	const platforms:Record<string, string> = {Windows: 'win32', Mac: 'darwin', Linux: 'linux'};

	return {
		stdin,
		process: {
			stdin,
			stdout: {write: (data:string | Uint8Array) => onOutput(Buffer.from(data as string))},
			platform: platforms[options.platform],
			env: {},
			cwd: () => options.root,
			exit: () => self.close(),
			hrtime: () => [Math.floor(performance.now() / 1000), performance.now() % 1000 * 1000000]
		},
		require: (name) => modules[name]
	};
}
