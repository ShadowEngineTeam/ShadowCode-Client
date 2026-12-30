import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { HScriptCheck } from '../bridge/protocol';
import { findHScriptProblems } from './hscriptProblems';
import { findEmbeddedProblems, findLuaProblems } from './luaProblems';
import type { Problem } from './problems';
import type { ScriptNames } from './scriptNames';

/**
 * Waits for a break in the typing.
 */
const DELAY:number = 250;

/**
 * Shows mistakes in Lua and HScript while they are typed.
 */
export function registerChecks(api:typeof vscode, bridge:Bridge, names:ScriptNames, luaNames:Set<string>):void
{
	const problems:vscode.DiagnosticCollection = api.languages.createDiagnosticCollection('scripts');
	const timers:Map<string, number> = new Map();

	async function check(document:vscode.TextDocument):Promise<void>
	{
		const {version}:vscode.TextDocument = document;
		// Positions count the line ends of the file too
		const code:string = document.getText();
		const checkHScript = (haxe:string):Promise<HScriptCheck> => bridge.request('scripts.checkHScript', {}, new TextEncoder().encode(haxe));
		try
		{
			let found:Problem[];
			if (document.languageId === 'lua')
			{
				const output:string = await bridge.request('scripts.checkLua', {}, new TextEncoder().encode(code));
				found = [...findLuaProblems(code, output, names, luaNames), ...await findEmbeddedProblems(code, output, names, checkHScript)];
			}
			else
				found = findHScriptProblems(code, await checkHScript(code), names);
			if (!document.isClosed && document.version === version)
				problems.set(document.uri, found.map(({start, end, message, isError, isHint}) => new api.Diagnostic(
					new api.Range(document.positionAt(start), document.positionAt(end)),
					message,
					isError ? api.DiagnosticSeverity.Error : isHint ? api.DiagnosticSeverity.Information : api.DiagnosticSeverity.Warning
				)));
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
