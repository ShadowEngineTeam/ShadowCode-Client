import type { NodeOptions } from './channel';

// Extensions get another one, that can only start their own files
const {Worker}:{ Worker:typeof globalThis.Worker } = self;

/**
 * Another file of an extension that runs like its own program. A lot of language servers are made like this.
 */
export interface ProgramSettings
{
	options:NodeOptions;
	/**
	 * Where the extension is, see createFiles.
	 */
	extension:{ location:string; name:string };
	script:string;
	args:string[];
	env:Record<string, string>;
	folder:string;
	/**
	 * For worker_threads.
	 */
	thread?:{ data:unknown };
}

export type ToProgram =
	| { type:'start'; settings:ProgramSettings }
	| { type:'message'; message:unknown }
	| { type:'input'; data:Uint8Array | null };

export type FromProgram =
	| { type:'message'; message:unknown }
	| { type:'output'; stream:'stdout' | 'stderr'; data:Uint8Array }
	| { type:'error'; message:string; stack?:string }
	| { type:'exit'; code:number }
	/**
	 * Only real ones, there was one with this name or there wasn't.
	 */
	| { type:'started' }
	| { type:'missing' }
	| { type:'notice'; text:string }
	/**
	 * Only the first worker can talk to the page.
	 */
	| { type:'sound'; id:string; sound:Uint8Array<ArrayBuffer> }
	| { type:'stopSound'; id:string };

export function startProgram(settings:ProgramSettings, onMessage:(message:FromProgram)=>void):{ send(message:ToProgram):void; stop():void }
{
	const worker:Worker = new Worker(new URL('./program.worker.ts', import.meta.url), {type: 'module', name: settings.script});
	worker.onmessage = ({data}:MessageEvent<FromProgram>) => onMessage(data);
	worker.onerror = (event) => onMessage({type: 'error', message: event.message || 'The program could not be started'});
	worker.postMessage({type: 'start', settings} satisfies ToProgram);

	return {send: (message) => worker.postMessage(message), stop: () => worker.terminate()};
}
