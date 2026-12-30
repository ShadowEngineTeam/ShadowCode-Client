import type * as vscode from 'vscode';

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
	openProject(folder:string, mod:string):void;
	/**
	 * With the folder of mods/name, where the app keeps them. A new one gets an example.
	 */
	openMod(name:string):void;
	/**
	 * With the file dialog of the system. Calls `shadowCodeChosen` with the path, or null when nothing was chosen.
	 */
	choose(folder:boolean):void;
}

declare global
{
	interface Window
	{
		shadowCodeApp?:PhoneApp;
		shadowCodeBack?:()=>boolean;
		shadowCodeChosen?:(path:string | null)=>void;
	}
}

/**
 * These get their own layout. Computers with a touch screen have a mouse too, so they keep the normal one.
 */
export const isPhone:boolean = matchMedia('(pointer: coarse) and (hover: none)').matches;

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

	document.querySelector('.phone-message')?.remove();
	const message:HTMLElement = document.createElement('div');
	message.className = 'phone-message';
	message.textContent = text;
	document.querySelector('.phone-layout')!.append(message);
	setTimeout(() => message.remove(), 3000);
}
