import { type Bridge, BridgeError } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import type { FileAnswer } from './app';

/**
 * Files that other apps on Android keep for themselves have a made up path, see Documents.java of the app.
 */
export function isDocument(path:string):boolean
{
	return path.startsWith('/saf/');
}

/**
 * Lets the editor use them like any other file.
 */
export function connectDocuments(bridge:Bridge, app:AppInfo):AppInfo
{
	const phone:typeof window.shadowCodeApp = window.shadowCodeApp;
	if (!phone?.requestFile)
		return app;

	const waiting:Map<number, (answer:FileAnswer)=>void> = new Map();
	let next:number = 0;
	window.shadowCodeFile = (id, answer) =>
	{
		waiting.get(id)?.(answer);
		waiting.delete(id);
	};

	bridge.answerFile = (method, params, body) =>
	{
		if (!isDocument((params as { path?:string }).path ?? ''))
			return null;

		return new Promise((resolve, reject) =>
		{
			const id:number = next++;
			waiting.set(id, ({result, error}) =>
			{
				if (error)
					reject(new BridgeError(error.code, error.message));
				else
					resolve(method === 'fs.readFile' ? fromBase64(result as string) : result);
			});
			phone.requestFile!(id, method, JSON.stringify(params), body ? toBase64(body) : null);
		});
	};

	bridge.onEvent('documents.asked', async ({id, method, params}, body) =>
	{
		try
		{
			const result:unknown = await bridge.answerFile!(method, params, body);
			if (result instanceof Uint8Array)
				await bridge.request('documents.answer', {id, isFile: true}, result);
			else
				await bridge.request('documents.answer', {id, result});
		}
		catch (error)
		{
			await bridge.request('documents.answer', {id, error: {code: error instanceof BridgeError ? error.code : 'Internal', message: (error as Error).message}});
		}
	});

	const [folder]:[string, string] = JSON.parse(phone.getLast());

	return isDocument(folder) ? {...app, root: folder, name: folder.slice(folder.lastIndexOf('/') + 1), hasFolder: true, isDocuments: true} : app;
}

function fromBase64(text:string):Uint8Array
{
	return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

function toBase64(bytes:Uint8Array):string
{
	let text:string = '';
	// Functions can't have too many arguments
	for (let i:number = 0; i < bytes.length; i += 0x8000)
		text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));

	return btoa(text);
}
