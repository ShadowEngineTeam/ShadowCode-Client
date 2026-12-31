import { createSyncRequest, type SyncRequest } from '../bridge/syncRequest';
import type { SoundPlayer } from './children';
import type { ExtensionFiles } from './fileSystem';
import { createFiles } from './files';
import { createModules, type NodeModules } from './modules';
import { createLoader } from './packages';
import type { FromProgram, ProgramSettings, ToProgram } from './programs';

const send = (message:FromProgram):void => self.postMessage(message);

/**
 * Input can come before the program was loaded.
 */
let waiting:ToProgram[] | null = [];
let receive:(message:ToProgram)=>void = nothing;
let isDone:boolean = false;

function nothing():void {}

const player:SoundPlayer = {
	play(sound, onEnd)
	{
		const id:string = crypto.randomUUID();
		send({type: 'sound', id, sound: new Uint8Array(sound)});
		onEnd();

		return () => send({type: 'stopSound', id});
	}
};

/**
 * Runs one file of an extension like Node does with a program.
 */
function start(settings:ProgramSettings):void
{
	const request:SyncRequest = createSyncRequest(settings.options.requestUrl);
	const files:ExtensionFiles = createFiles(settings.extension, settings.options, request);
	const node:NodeModules = createModules({
		program: settings, request, files,
		sounds: player,
		notice: (text) => send({type: 'notice', text}),
		log: (text) => console.log(`[${settings.extension.name}] ${text}`),
		host: {
			send: (message) => send({type: 'message', message}),
			write: (stream, data) => send({type: 'output', stream, data}),
			exit(code)
			{
				isDone = true;
				send({type: 'exit', code});
			}
		}
	});
	const {process} = node;
	const fail = (error:unknown):void =>
	{
		if (process.emit('uncaughtException', error) || isDone)
			return;

		send({type: 'error', message: error instanceof Error ? error.message : String(error), ...(error instanceof Error && error.stack ? {stack: error.stack} : {})});
	};
	self.addEventListener('error', (event) =>
	{
		event.preventDefault();
		fail(event.error ?? event.message);
	});
	self.addEventListener('unhandledrejection', (event) =>
	{
		event.preventDefault();
		if (!process.emit('unhandledRejection', event.reason, event.promise))
			fail(event.reason);
	});

	receive = (message) =>
	{
		switch (message.type)
		{
			case 'message':
				(settings.thread ? (node.require('worker_threads') as { parentPort:any }).parentPort : process).emit('message', message.message);
				break;
			case 'input':
				process.stdin.push(message.data && (node.require('buffer') as { Buffer:{ from(data:Uint8Array):Uint8Array } }).Buffer.from(message.data));
		}
	};
	Object.assign(self, {process, global: self});

	try
	{
		createLoader(files, node)(settings.script);
	}
	catch (error)
	{
		// process.exit doesn't stop the code that called it
		fail(error);
	}

	const before:ToProgram[] = waiting!;
	waiting = null;
	setTimeout(() => before.forEach((message) => receive(message)));
}

self.addEventListener('message', ({data}:MessageEvent<ToProgram>) =>
{
	if (data.type === 'start')
		start(data.settings);
	else if (waiting)
		waiting.push(data);
	else
		receive(data);
});
