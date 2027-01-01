import { toSocketUrl } from '../bridge/pageSocket';
import { Bridge, BridgeError } from '../bridge/bridge';
import type { ProgramStart, RunResult } from '../bridge/protocol';
import type { SyncRequest } from '../bridge/syncRequest';
import type { NodeOptions } from './channel';
import type { FromProgram, ToProgram } from './programs';

export type StartSettings = Omit<ProgramStart, 'id' | 'environment'> & { environment:Record<string, string | undefined> };

/**
 * Programs of the computer, see source/project/Programs.hx. Our own git also works on phones, it's a part of the app.
 */
export interface RealPrograms
{
	canStart(program:string):boolean;
	start(settings:StartSettings, onMessage:(message:FromProgram)=>void):{ send(message:ToProgram):void; stop():void };
	/**
	 * Waits for it, null when there is no such program.
	 */
	run(settings:StartSettings, input?:Uint8Array):RunResult | null;
}

let bridge:Bridge | null = null;

const complete = ({environment, ...settings}:StartSettings):ProgramStart => ({
	...settings,
	id: Math.floor(Math.random() * 2 ** 31),
	environment: Object.entries(environment).filter(([, value]) => value !== undefined).map(([name, value]) => `${name}=${value}`)
});

export function createRealPrograms({requestUrl, environment}:NodeOptions, request:SyncRequest):RealPrograms
{
	return {
		canStart: (program) => environment !== null || program === 'git' || program === 'libgit2',
		start(settings, onMessage)
		{
			// Each worker has its own connection, only once one is needed
			bridge ??= new Bridge(toSocketUrl(requestUrl));
			bridge.connect();
			const used:Bridge = bridge;
			const all:ProgramStart = complete(settings);
			const {id}:ProgramStart = all;
			const stops:(()=>void)[] = [
				used.onEvent('program.output', (output, body) => output.id === id && onMessage({type: 'output', stream: output.stream, data: body!})),
				used.onEvent('program.exit', (exit) => exit.id === id && end({type: 'exit', code: exit.code!}))
			];
			function end(message:FromProgram):void
			{
				stops.forEach((stop) => stop());
				onMessage(message);
			}

			// One after the other, the app answers several requests at once
			let last:Promise<unknown> = used.request('program.start', all).then(() => onMessage({type: 'started'}), (error) => end(error instanceof BridgeError && error.code === 'NotFound' ? {type: 'missing'} : {type: 'error', message: error.message}));
			const add = (run:()=>Promise<unknown>):void => void (last = last.then(run).catch(() => {}));

			return {
				send: (message) => message.type === 'input' && add(() => used.request('program.write', {id}, message.data ?? undefined)),
				stop: () => add(() => used.request('program.stop', {id}))
			};
		},
		run(settings, input)
		{
			try
			{
				return request('program.run', complete(settings), input);
			}
			catch (error)
			{
				if (error instanceof BridgeError && error.code === 'NotFound')
					return null;

				throw error;
			}
		}
	};
}
