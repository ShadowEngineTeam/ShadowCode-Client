import type { ToHost } from '../bridge/pageSocket';
import { getMod, ROOT } from './web';

/**
 * Shadow Code itself, compiled to WebAssembly. See source/bridge/Page.hx
 */
interface Program
{
	/**
	 * What the next question has, read while asking.
	 */
	request:Uint8Array;
	ENV:Record<string, string>;
	FS:{ writeFile(path:string, data:Uint8Array):void };
	preRun:(()=>void)[];
	onRuntimeInitialized():void;
	/**
	 * Whether the browser itself keeps the files, from the page of the game like the next one.
	 */
	limeOPFS?:boolean;
	/**
	 * Tells the page of the game, which notices the changed files then.
	 */
	limeSaveFiles?(changed:string[]):void;
	onAnswer(id:number, isText:boolean, data:Uint8Array<ArrayBuffer>):void;
	onTell(type:string, text:string):void;
	onAbort(reason:unknown):void;
	_shadowCodeAsk(id:number, isText:number, length:number):void;
}

declare global
{
	interface Window
	{
		Module?:Partial<Program>;
		/**
		 * Keeps files between visits, from the page of the game.
		 */
		limeStorage?:(program:Partial<Program>, paths:string[])=>void;
	}
}

/**
 * Of the game, which sends the traces of mods there.
 */
const GAME_CHANNEL:string = 'shadow-code-game';
const STUBS:string = '/tmp/classes.zip';

/**
 * Starts the program and answers with it.
 *
 * @return The name of the channel it's reached with.
 */
export async function startProgram():Promise<string>
{
	const [stubs] = await Promise.all([download('classes.zip'), loadScript('../storage.js')]).catch((error:Error) =>
	{
		throw new Error(`${error.message} The web version of Shadow Code only works inside the one of Shadow Engine, as its "shadowcode" folder.`);
	});

	const program:Partial<Program> = {};
	const ready:Promise<void> = new Promise((resolve, reject) =>
	{
		program.onTell = (type, text) =>
		{
			if (type === 'ready')
				resolve();
			else if (type === 'built')
				program.limeSaveFiles?.([text]);
			else
				reject(new Error(text));
		};
		program.onAbort = (reason) => reject(new Error(String(reason)));
	});
	program.onRuntimeInitialized = () => program.FS!.writeFile(STUBS, stubs);
	window.Module = program;
	window.limeStorage!(program, [ROOT]);
	program.preRun!.push(() =>
	{
		const mod:string = getMod();
		// Haxe is a lot slower here, collecting garbage less often saves a third of its first build
		Object.assign(program.ENV!, {HOME: ROOT, OCAMLRUNPARAM: 's=4M,o=400', SHADOW_CODE_STUBS: STUBS}, mod === '' ? {} : {SHADOW_CODE_PROJECT: `${ROOT}/projects/${mod}`, SHADOW_CODE_MOD: `${ROOT}/mods/${mod}`});
	});
	await loadScript('ShadowCode.js');
	await ready;

	return answer(program as Program);
}

function answer(program:Program):string
{
	const page:string = crypto.randomUUID();
	const channels:Map<string, BroadcastChannel> = new Map();
	const waiting:Map<number, string> = new Map();
	let nextId:number = 1;

	const emit = (data:string | ArrayBuffer):void => channels.forEach((channel) => channel.postMessage(data));

	program.onAnswer = (id, isText, bytes) =>
	{
		const data:string | ArrayBuffer = isText ? new TextDecoder().decode(bytes) : bytes.buffer;
		if (id === 0)
		{
			emit(data);

			return;
		}

		const client:string = waiting.get(id)!;
		waiting.delete(id);
		const channel:BroadcastChannel | undefined = channels.get(client);
		if (channel)
		{
			channel.postMessage(data);

			return;
		}

		// Someone who only has one question
		const once:BroadcastChannel = new BroadcastChannel(client);
		once.postMessage(data);
		once.close();
	};

	new BroadcastChannel(page).onmessage = ({data: {client, data}}:MessageEvent<ToHost>) =>
	{
		if (data === undefined)
			channels.set(client, new BroadcastChannel(client));
		else if (data === null)
		{
			channels.get(client)?.close();
			channels.delete(client);
		}
		else
		{
			const id:number = nextId++;
			waiting.set(id, client);
			program.request = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
			program._shadowCodeAsk(id, typeof data === 'string' ? 1 : 0, program.request.length);
		}
	};

	new BroadcastChannel(GAME_CHANNEL).onmessage = ({data: {mod, text}}:MessageEvent<{ mod:string; text:string }>) =>
	{
		if (mod === getMod())
			emit(JSON.stringify({event: 'game.trace', params: {text}}));
	};

	return page;
}

async function download(path:string):Promise<Uint8Array>
{
	const response:Response = await fetch(new URL(path, document.baseURI));
	if (!response.ok)
		throw new Error(`${path} could not be downloaded (${response.status}).`);

	return new Uint8Array(await response.arrayBuffer());
}

function loadScript(path:string):Promise<void>
{
	return new Promise((resolve, reject) =>
	{
		const script:HTMLScriptElement = document.createElement('script');
		script.src = new URL(path, document.baseURI).href;
		script.onload = () => resolve();
		script.onerror = () => reject(new Error(`${path} could not be loaded.`));
		document.head.append(script);
	});
}
