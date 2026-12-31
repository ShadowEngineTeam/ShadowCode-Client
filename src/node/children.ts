import { Buffer } from 'buffer/';
import type { NodeOptions } from './channel';
import { type Command, readCommand } from './commands';
import { type Callback, createError, splitCallback } from './errors';
import { type FromProgram, type ProgramSettings, startProgram, type ToProgram } from './programs';
import type { RealPrograms, StartSettings } from './realPrograms';
import type { StreamModule } from './streams';
import { EventEmitter } from './streams';

export interface SoundPlayer
{
	play(sound:Uint8Array, onEnd:()=>void):()=>void;
}

export interface ChildSettings
{
	options:NodeOptions;
	extension:ProgramSettings['extension'];
	sounds:SoundPlayer;
	/**
	 * Tells the user what an extension can't do here.
	 */
	notice(text:string):void;
	exists(path:string):boolean;
	read(path:string):Uint8Array;
	resolve(path:string, folder?:string):string;
	getFolder():string;
	env:Record<string, string>;
	/**
	 * Null when only imitated ones can be started.
	 */
	programs:RealPrograms | null;
	/**
	 * Other programs need the real path of files that belong to the extension.
	 */
	toReal(text:string):string;
}

interface StartOptions
{
	cwd?:string | URL;
	env?:Record<string, string>;
	stdio?:string | (string | null | undefined)[];
	silent?:boolean;
	encoding?:string;
	signal?:AbortSignal;
	timeout?:number;
	shell?:boolean | string;
	input?:string | Uint8Array;
}

export const EXECUTABLE:string = '/usr/bin/node';
export const VERSION:string = '22.0.0';

/**
 * Node's child_process and worker_threads.
 */
export function createChildren(settings:ChildSettings, {Readable, Writable}:StreamModule):{ childProcess:object; Thread:unknown }
{
	const {sounds, notice, programs, toReal}:ChildSettings = settings;
	const nothing = ():void => {};

	const createOutput = ():any => new Readable({read: nothing});

	function open(script:string, args:string[], {cwd, env}:StartOptions, onMessage:(message:FromProgram)=>void, thread?:{ data:unknown }):ReturnType<typeof startProgram>
	{
		const folder:string = getFolder(cwd);
		const stops:Map<string, ()=>void> = new Map();
		const program = startProgram({
			options: settings.options,
			extension: settings.extension,
			script: settings.resolve(script, folder),
			args,
			env: Object.fromEntries(Object.entries(env ?? settings.env).filter(([, value]) => typeof value === 'string')),
			folder,
			...(thread ? {thread} : {})
		}, (message) =>
		{
			if (message.type === 'notice')
				notice(message.text);
			else if (message.type === 'sound')
				stops.set(message.id, sounds.play(message.sound, () => stops.delete(message.id)));
			else if (message.type === 'stopSound')
				stops.get(message.id)?.();
			else
				onMessage(message);
		});

		return program;
	}

	const getFolder = (cwd:StartOptions['cwd']):string => cwd ? settings.resolve(cwd instanceof URL ? decodeURIComponent(cwd.pathname) : cwd) : settings.getFolder();

	/**
	 * @param isLine Whether it's written like in a terminal.
	 */
	function getSettings(program:string, args:string[], {cwd, env, shell}:StartOptions, isLine:boolean):StartSettings
	{
		const isShell:boolean = isLine || Boolean(shell);

		return {
			program: toReal(isShell ? [program, ...args].join(' ') : program),
			args: isShell ? [] : args.map(toReal),
			folder: toReal(getFolder(cwd)),
			environment: Object.fromEntries(Object.entries(env ?? settings.env).map(([name, value]) => [name, value === undefined ? undefined : toReal(String(value))])),
			isShell
		};
	}

	/**
	 * What a started program looks like.
	 */
	class ChildProcess extends EventEmitter
	{
		public readonly pid:number = Math.floor(Math.random() * 30000) + 1000;
		public readonly stdout:any;
		public readonly stderr:any;
		public readonly stdin:any;
		public readonly stdio:unknown[];
		public readonly spawnfile:string;
		public readonly spawnargs:string[];
		public exitCode:number | null = null;
		public signalCode:string | null = null;
		public killed:boolean = false;
		public connected:boolean;
		private stop:()=>void = nothing;
		private program:ReturnType<typeof startProgram> | null = null;
		private readonly isReal:boolean;

		public constructor(command:Command, file:string, args:string[], start:StartOptions, private readonly hasMessages:boolean, isLine:boolean = false)
		{
			super();

			const has = (index:number):boolean => (Array.isArray(start.stdio) ? start.stdio[index] : start.stdio) !== 'ignore' && !(hasMessages && !start.silent && start.stdio === undefined && index > 0);
			this.spawnfile = file;
			this.spawnargs = [file, ...args];
			this.connected = hasMessages;
			this.stdout = has(1) ? createOutput() : null;
			this.stderr = has(2) ? createOutput() : null;
			const waiting:(Uint8Array | null)[] = [];
			const input = (data:Uint8Array | null):void => this.program ? this.program.send({type: 'input', data}) : void waiting.push(data);
			this.stdin = has(0) ? new Writable({
				write(part:Uint8Array, _:string, done:()=>void)
				{
					input(new Uint8Array(part));
					done();
				},
				final(done:()=>void)
				{
					input(null);
					done();
				}
			}) : null;
			this.stdio = [this.stdin, this.stdout, this.stderr];
			start.signal?.addEventListener('abort', () => this.kill());
			if (start.timeout)
				setTimeout(() => this.exitCode === null && this.signalCode === null && this.kill(), start.timeout);
			this.isReal = command.kind === 'unknown' && programs !== null;
			if (this.isReal)
			{
				this.program = programs!.start(getSettings(file, args, start, isLine), (message) => this.receive(message));
				if (!this.stdin)
					this.program.send({type: 'input', data: null});
			}

			if (command.kind === 'program')
			{
				// Messages can be sent right away
				this.program = open(command.script, command.args, start, (message) => this.receive(message));
				waiting.forEach((data) => input(data));
			}

			// After whoever started it added its listeners
			setTimeout(() => this.run(command));
		}

		public send(message:unknown, ...all:any[]):boolean
		{
			if (!this.program || !this.connected)
				return false;

			this.program.send({type: 'message', message: toMessage(message)});
			const [, callback] = splitCallback(all);
			if (callback)
				queueMicrotask(() => callback(null));

			return true;
		}

		public disconnect():void
		{
			this.connected = false;
			this.emit('disconnect');
		}

		public kill(signal:string | number = 'SIGTERM'):boolean
		{
			// Only asks if it's still there
			if (signal === 0)
				return this.exitCode === null && this.signalCode === null;

			this.killed = true;
			this.stop();
			this.program?.stop();
			this.end(null, String(signal));

			return true;
		}

		public ref():void {}

		public unref():void {}

		private run(command:Command):void
		{
			// Says it itself
			if (this.isReal)
				return;

			switch (command.kind)
			{
				case 'unknown':
					notice(`It wanted to start "${command.program}". Other programs can't run here, so a part of it won't work.`);
					this.miss(command.program);
					break;
				case 'answer':
					this.emit('spawn');
					if (command.output)
						this.stdout?.push(Buffer.from(`${command.output}\n`));
					this.end(command.code, null);
					break;
				case 'sound':
					if (this.killed)
						return;
					this.emit('spawn');
					this.stop = sounds.play(settings.read(command.path), () => this.end(0, null));
					break;
				case 'program':
					this.emit('spawn');
			}
		}

		private miss(program:string):void
		{
			this.emit('error', createError('ENOENT', `spawn ${program} ENOENT`, {syscall: `spawn ${program}`, path: program, spawnargs: this.spawnargs.slice(1)}));
			this.end(-2, null);
		}

		private receive(message:FromProgram):void
		{
			switch (message.type)
			{
				case 'started':
					this.emit('spawn');
					break;
				case 'missing':
					this.miss(this.spawnfile);
					break;
				case 'message':
					if (this.hasMessages)
						this.emit('message', message.message);
					break;
				case 'output':
					(message.stream === 'stdout' ? this.stdout : this.stderr)?.push(Buffer.from(message.data));
					break;
				case 'error':
					console.error(message.stack ?? message.message);
					this.stderr?.push(Buffer.from(`${message.stack ?? message.message}\n`));
					this.end(1, null);
					break;
				case 'exit':
					this.end(message.code, null);
			}
		}

		private end(code:number | null, signal:string | null):void
		{
			if (this.exitCode !== null || this.signalCode !== null)
				return;

			this.exitCode = code;
			this.signalCode = signal;
			this.program?.stop();
			this.stdout?.push(null);
			this.stderr?.push(null);
			this.stdin?.destroy();
			if (this.connected)
				this.disconnect();
			this.emit('exit', code, signal);
			setTimeout(() => this.emit('close', code, signal));
		}
	}

	const read = (program:string, args:string[], start:StartOptions = {}):Command =>
		readCommand(program, args, (path) => settings.exists(start.cwd ? settings.resolve(path, String(start.cwd)) : path), programs !== null);

	function run(program:string, args:string[], start:StartOptions, callback:Callback | null, isLine:boolean = false):ChildProcess
	{
		const started:ChildProcess = new ChildProcess(read(program, args, start), program, args, start, false, isLine);
		if (!callback)
			return started;

		let error:unknown = null;
		const output:{ stdout:Uint8Array[]; stderr:Uint8Array[] } = {stdout: [], stderr: []};
		started.stdout?.on('data', (data:Uint8Array) => output.stdout.push(data));
		started.stderr?.on('data', (data:Uint8Array) => output.stderr.push(data));
		started.on('error', (found) => error = found);
		started.on('close', (code) =>
		{
			const [text, errors] = [output.stdout, output.stderr].map((parts) =>
			{
				const all:Buffer = Buffer.concat(parts as Buffer[]);

				return start.encoding === 'buffer' ? all : all.toString();
			});
			callback(error ?? (code === 0 ? null : Object.assign(new Error(`Command failed: ${program}`), {code, killed: started.killed, cmd: program, stdout: text, stderr: errors})), text, errors);
		});

		return started;
	}

	function runNow(program:string, args:string[], start:StartOptions = {}, isLine:boolean = false):{ status:number | null; error?:Error; output:string; errors?:string }
	{
		const command:Command = read(program, args, start);
		if (command.kind === 'unknown' && programs)
		{
			const result = programs.run(getSettings(program, args, start, isLine), start.input === undefined ? undefined : new Uint8Array(Buffer.from(start.input as string)));

			return result ? {status: result.code, output: result.output, errors: result.errors} : {status: null, output: '', error: createError('ENOENT', `spawnSync ${program} ENOENT`, {syscall: `spawnSync ${program}`, path: program})};
		}

		switch (command.kind)
		{
			case 'sound':
				sounds.play(settings.read(command.path), nothing);

				return {status: 0, output: ''};
			case 'answer':
				return {status: command.code, output: command.output};
			default:
				notice(`It wanted to start "${command.kind === 'program' ? command.script : command.program}". Other programs can't run here, so a part of it won't work.`);

				return {status: null, output: '', error: createError('ENOENT', `spawnSync ${program} ENOENT`, {syscall: `spawnSync ${program}`, path: program})};
		}
	}

	function runOrThrow(program:string, args:string[], start:StartOptions = {}, isLine:boolean = false):unknown
	{
		const {status, error, output, errors = ''} = runNow(program, args, start, isLine);
		if (status !== 0)
			throw error ?? Object.assign(new Error(`Command failed: ${program}\n${errors}`), {status, stdout: Buffer.from(output), stderr: Buffer.from(errors)});

		return start.encoding && start.encoding !== 'buffer' ? output : Buffer.from(output);
	}

	/**
	 * Arguments can be left out, before the settings.
	 */
	function split(all:any[]):[args:string[], start:StartOptions, callback:Callback | null]
	{
		const [rest, callback] = splitCallback(all);
		const args:string[] = Array.isArray(rest[0]) ? rest[0].map(String) : [];
		const start:StartOptions | undefined = rest.find((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));

		return [args, start ?? {}, callback];
	}

	const childProcess:object = {
		ChildProcess,
		exec: (command:string, ...all:any[]) =>
		{
			const [, start, callback] = split(all);

			return run(command, [], start, callback, true);
		},
		execFile: (program:string, ...all:any[]) => run(program, ...split(all)),
		execFileSync: (program:string, ...all:any[]) =>
		{
			const [args, start] = split(all);

			return runOrThrow(program, args, start);
		},
		execSync: (command:string, start?:StartOptions) => runOrThrow(command, [], start, true),
		fork: (script:string | URL, ...all:any[]) =>
		{
			const [args, start] = split(all);

			return new ChildProcess({kind: 'program', script: script instanceof URL ? decodeURIComponent(script.pathname) : script, args}, EXECUTABLE, [String(script), ...args], start, true);
		},
		spawn: (program:string, ...all:any[]) =>
		{
			const [args, start] = split(all);

			return new ChildProcess(read(program, args, start), program, args, start, Array.isArray(start.stdio) && start.stdio.includes('ipc'));
		},
		spawnSync: (program:string, ...all:any[]) =>
		{
			const [args, start] = split(all);
			const {status, error, output, errors = ''} = runNow(program, args, start);
			const convert = (text:string):unknown => start.encoding && start.encoding !== 'buffer' ? text : Buffer.from(text);

			return {pid: 0, status, signal: null, stdout: convert(output), stderr: convert(errors), output: [null, convert(output), convert(errors)], ...(error ? {error} : {})};
		}
	};

	class Thread extends EventEmitter
	{
		public readonly threadId:number = Math.floor(Math.random() * 1e6) + 1;
		public readonly stdout:any = createOutput();
		public readonly stderr:any = createOutput();
		private readonly program:ReturnType<typeof startProgram>;
		private isDone:boolean = false;

		public constructor(script:string | URL, {argv = [], env, workerData}:{ argv?:string[]; env?:Record<string, string>; workerData?:unknown } = {})
		{
			super();

			this.program = open(script instanceof URL ? decodeURIComponent(script.pathname) : script, argv, env ? {env} : {}, (message) =>
			{
				switch (message.type)
				{
					case 'message':
						this.emit('message', message.message);
						break;
					case 'output':
						this[message.stream].push(Buffer.from(message.data));
						break;
					case 'error':
						this.emit('error', Object.assign(new Error(message.message), {stack: message.stack}));
						this.end(1);
						break;
					case 'exit':
						this.end(message.code);
				}
			}, {data: workerData});
			setTimeout(() => this.emit('online'));
		}

		public postMessage(message:unknown):void
		{
			this.program.send({type: 'message', message});
		}

		public async terminate():Promise<number>
		{
			this.end(1);

			return 1;
		}

		public ref():void {}

		public unref():void {}

		private end(code:number):void
		{
			if (this.isDone)
				return;

			this.isDone = true;
			this.program.stop();
			this.emit('exit', code);
		}
	}

	return {childProcess, Thread};
}

/**
 * Programs send each other JSON, so functions and such are left out.
 */
export function toMessage(message:unknown):unknown
{
	return message === undefined ? undefined : JSON.parse(JSON.stringify(message));
}

export type { ToProgram };
