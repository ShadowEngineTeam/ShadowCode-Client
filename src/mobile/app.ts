import type * as vscode from 'vscode';
import type { ErrorCode } from '../bridge/protocol';

/**
 * What the Android and iOS apps offer to the page. Missing in a browser.
 */
export interface PhoneApp
{
	setKeyboard(visible:boolean):void;
	getClipboard():string;
	setClipboard(text:string):void;
	/**
	 * Of the status and navigation bar, like #181818.
	 */
	setBarColor(color:string):void;
	/**
	 * Has the folders of mods and their code. It's the one of the game once that opened something, and the app's own without the game.
	 */
	getRoot():string;
	/**
	 * The folder and mod that should be open, as JSON. They are empty when there is none.
	 */
	getLast():string;
	/**
	 * Opened again the next time.
	 */
	remember(folder:string, mod:string):void;
	/**
	 * With the file dialog of the system. Calls `shadowCodeChosen` with the path, or null when nothing was chosen.
	 */
	choose(folder:boolean):void;
	/**
	 * The same for where a new file with this name goes.
	 */
	saveAs(name:string):void;
	/**
	 * Sends something to https://github.com/login/path, websites aren't allowed to. Answers with `shadowCodeLogin`, null when it wasn't reached.
	 */
	login(id:number, path:string, body:string):void;
	/**
	 * For files of other apps, only on Android. Answers with `shadowCodeFile`.
	 */
	requestFile?(id:number, method:string, params:string, body:string | null):void;
}

export interface FileAnswer
{
	result?:unknown;
	error?:{ code:ErrorCode; message:string };
}

declare global
{
	interface Window
	{
		shadowCodeApp?:PhoneApp;
		shadowCodeBack?:()=>boolean;
		shadowCodeFile?:(id:number, answer:FileAnswer)=>void;
		shadowCodeLogin?:(id:number, text:string | null)=>void;
		shadowCodeChosen?:(path:string | null)=>void;
		/**
		 * Opens what `getLast` has, for when the game opens a mod while the editor is running.
		 */
		shadowCodeOpen?:()=>void;
	}
}

/**
 * These get their own layout. Computers with a touch screen have a mouse too, so they keep the normal one.
 */
export const isPhone:boolean = matchMedia('(pointer: coarse) and (hover: none)').matches;

/**
 * Links open in the browser, but the page of the app hears that it's left first. VS Code would stop its extensions then, and never start them again.
 * Has to be called before the editor listens.
 */
export function stayOpen(onLeave:()=>void):void
{
	window.addEventListener('beforeunload', (event) =>
	{
		event.stopImmediatePropagation();
		onLeave();
	});
}

export async function readClipboard():Promise<string>
{
	return window.shadowCodeApp?.getClipboard() ?? await navigator.clipboard.readText();
}

export async function writeClipboard(text:string):Promise<void>
{
	if (window.shadowCodeApp)
		window.shadowCodeApp.setClipboard(text);
	else
		await navigator.clipboard.writeText(text);
}

/**
 * In the status bar, the phone layout has none.
 */
export function showDone(api:typeof vscode, text:string):void
{
	if (!isPhone)
	{
		api.window.setStatusBarMessage(`$(check) ${text}`, 5000);
		return;
	}

	showMessage(text);
}

export function showMessage(text:string):void
{
	document.querySelector('.phone-message')?.remove();
	const message:HTMLElement = document.createElement('div');
	message.className = 'phone-message';
	message.textContent = text;
	document.querySelector('.phone-layout')!.append(message);
	setTimeout(() => message.remove(), 3000);
}
