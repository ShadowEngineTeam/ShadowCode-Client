import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';

/**
 * Waits for a break in the typing.
 */
const DELAY:number = 250;

export interface LuaMessage
{
	/**
	 * Counted from 0, the columns are in bytes.
	 */
	start:[number, number];
	end:[number, number];
	text:string;
	/**
	 * Calls a function that the file doesn't have, the text is its name.
	 */
	isUnknownCall:boolean;
}

/**
 * See native/luau/LuaCheck.h of the app.
 */
export function readLuaMessages(output:string):LuaMessage[]
{
	return [...output.matchAll(/^([EC]) (\d+) (\d+) (\d+) (\d+) (.*)$/gm)].map(([, kind, line, column, endLine, endColumn, text]) => ({
		start: [Number(line), Number(column)],
		end: [Number(endLine), Number(endColumn)],
		text: text!,
		isUnknownCall: kind === 'C'
	}));
}

/**
 * Where a byte of a line is in its text.
 */
export function toCharacter(line:string, bytes:number):number
{
	return new TextDecoder().decode(new TextEncoder().encode(line).slice(0, bytes)).length;
}

/**
 * Shows mistakes in Lua and HScript while they are typed.
 */
export function registerChecks(api:typeof vscode, bridge:Bridge, luaNames:Set<string>, knowsEngine:boolean):void
{
	const problems:vscode.DiagnosticCollection = api.languages.createDiagnosticCollection('scripts');
	const timers:Map<string, number> = new Map();

	async function checkLua(document:vscode.TextDocument, code:string):Promise<vscode.Diagnostic[]>
	{
		const toPosition = ([line, column]:[number, number]):vscode.Position =>
			line < document.lineCount ? new api.Position(line, toCharacter(document.lineAt(line).text, column)) : document.lineAt(document.lineCount - 1).range.end;
		const messages:LuaMessage[] = readLuaMessages(await bridge.request('scripts.checkLua', {}, new TextEncoder().encode(code)));

		const lines:Set<number> = new Set();
		// These can make functions that aren't visible in the code
		const hasHidden:boolean = /\b(_G|getfenv|setfenv|loadstring|require)\b/.test(code);

		return messages
			// The rest of a broken line only gets errors from the first one
			.filter(({start: [line], isUnknownCall}) => isUnknownCall || (!lines.has(line) && lines.add(line)))
			// Another script can make a function for this one, it's written in quotes then
			.filter(({isUnknownCall, text}) => !isUnknownCall || (knowsEngine && !hasHidden && !luaNames.has(text) && !code.includes(`'${text}'`) && !code.includes(`"${text}"`)))
			.map(({start, end, text, isUnknownCall}) => new api.Diagnostic(
				new api.Range(toPosition(start), toPosition(end)),
				isUnknownCall ? `Shadow Engine and this file have no function "${text}"` : text,
				isUnknownCall ? api.DiagnosticSeverity.Warning : api.DiagnosticSeverity.Error
			));
	}

	async function checkHScript(document:vscode.TextDocument, code:string):Promise<vscode.Diagnostic[]>
	{
		const found:{ start:number; end:number; message:string } | null = await bridge.request('scripts.checkHScript', {}, new TextEncoder().encode(code));

		return found ? [new api.Diagnostic(new api.Range(document.positionAt(found.start), document.positionAt(found.end)), found.message, api.DiagnosticSeverity.Error)] : [];
	}

	async function check(document:vscode.TextDocument):Promise<void>
	{
		const {version}:vscode.TextDocument = document;
		// VS Code counts positions with the line ends of the file
		const code:string = document.getText();
		try
		{
			const found:vscode.Diagnostic[] = document.languageId === 'lua' ? await checkLua(document, code) : await checkHScript(document, code);
			if (!document.isClosed && document.version === version)
				problems.set(document.uri, found);
		}
		catch (error)
		{
			console.warn('The script could not be checked', error);
		}
	}

	function schedule(document:vscode.TextDocument, delay:number):void
	{
		if (document.languageId !== 'lua' && document.languageId !== 'hscript')
			return;

		const name:string = document.uri.toString();
		clearTimeout(timers.get(name));
		timers.set(name, window.setTimeout(() =>
		{
			timers.delete(name);
			check(document);
		}, delay));
	}

	api.workspace.onDidOpenTextDocument((document) => schedule(document, 0));
	api.workspace.onDidChangeTextDocument(({document}) => schedule(document, DELAY));
	api.workspace.onDidCloseTextDocument((document) =>
	{
		clearTimeout(timers.get(document.uri.toString()));
		problems.delete(document.uri);
	});
	api.workspace.textDocuments.forEach((document) => schedule(document, 0));
}
