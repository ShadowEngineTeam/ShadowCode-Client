import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { HScriptCheck } from '../bridge/protocol';
import { type EmbeddedHaxe, findAllHaxe, readHaxe } from './embeddedHaxe';
import { type ScriptNames, findOwn, findSimilar } from './scriptNames';

/**
 * Waits for a break in the typing.
 */
const DELAY:number = 250;

/**
 * What HScript has without the engine giving it.
 */
const HSCRIPT_NAMES:string[] = ['this', 'super', 'null', 'true', 'false', 'trace', 'Array', 'Bool', 'Class', 'Dynamic', 'Enum', 'Float', 'IMap', 'Int', 'IntIterator', 'Map', 'String'];

const LUA_GLOBALS:string[] = ['_G', '_VERSION', 'arg', 'script', 'shared'];

export interface Problem
{
	/**
	 * Characters from the start of the file.
	 */
	start:number;
	end:number;
	message:string;
	isError:boolean;
}

export interface LuaMessage
{
	/**
	 * Counted from 0, the columns are in bytes.
	 */
	start:[number, number];
	end:[number, number];
	text:string;
	/**
	 * An error, or a global that the file doesn't have: one that is called, read or only written. Its text is the name then.
	 * `H` is a text with HScript, and the names that Lua gives it.
	 * `T` is a text that something is called with, which is a mistake when that's no function.
	 */
	kind:'E' | 'C' | 'R' | 'W' | 'T' | 'H';
}

/**
 * See native/luau/LuaCheck.h of the app.
 */
export function readLuaMessages(output:string):LuaMessage[]
{
	return [...output.matchAll(/^([ECRWTH]) (\d+) (\d+) (\d+) (\d+) (.*)$/gm)].map(([, kind, line, column, endLine, endColumn, text]) => ({
		start: [Number(line), Number(column)],
		end: [Number(endLine), Number(endColumn)],
		text: text!,
		kind: kind as LuaMessage['kind']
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
 * Says what's wrong with a name that nothing has. It's an error when it looks like another one, the rest can come from other scripts.
 */
function createProblem(name:string, start:number, end:number, others:Iterable<string>, what:string):Problem
{
	const similar:string | null = findSimilar(name, others);
	if (!similar && name.startsWith('Function_'))
	{
		// Only the engine has these
		const real:string[] = [...others].filter((other) => other.startsWith('Function_'));

		return {start, end, message: `"${name}" doesn't exist, there is only ${real.join(', ')}`, isError: true};
	}

	return {start, end, message: similar ? `"${name}" doesn't exist, did you mean "${similar}"?` : what, isError: similar !== null};
}

function getWords(code:string):Set<string>
{
	return new Set(code.match(/[A-Za-z_]\w*/g));
}

function createOffsets(code:string):(position:[number, number])=>number
{
	const starts:number[] = [0];
	for (let i:number = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1))
		starts.push(i + 1);

	return ([line, column]) => line >= starts.length ? code.length : starts[line]! + toCharacter(code.slice(starts[line], starts[line + 1]), column);
}

/**
 * Mistakes in what runHaxeCode gets. All of it runs in the same script, so one can use what another one has.
 */
export async function findEmbeddedProblems(code:string, output:string, names:ScriptNames, check:(haxe:string)=>Promise<HScriptCheck>):Promise<Problem[]>
{
	const toOffset:(position:[number, number])=>number = createOffsets(code);
	const messages:LuaMessage[] = readLuaMessages(output).filter(({kind}) => kind === 'H');
	const all:string = findAllHaxe(code);
	const shared:string[] = [...findOwn(all, 'hscript').map(({name}) => name), ...messages.flatMap(({text}) => text.split(' ')), ...Array.from(all.matchAll(/\b(\w+)\s*=(?!=)/g), (match) => match[1]!)];

	const found:Problem[][] = await Promise.all(messages.map(async ({start, end}) =>
	{
		const from:number = toOffset(start);
		const haxe:EmbeddedHaxe = readHaxe(code.slice(from, toOffset(end)), from);
		const problems:Problem[] = findHScriptProblems(haxe.code, await check(haxe.code), names, {shared, file: code});
		const toFile = (offset:number):number => haxe.offsets[Math.min(offset, haxe.offsets.length - 1)]!;

		return problems.map((problem) => ({...problem, start: toFile(problem.start), end: toFile(problem.end)}));
	}));

	return found.flat();
}

export function findLuaProblems(code:string, output:string, names:ScriptNames, known:Set<string>):Problem[]
{
	const toOffset:(position:[number, number])=>number = createOffsets(code);
	const messages:LuaMessage[] = readLuaMessages(output);
	const errors:LuaMessage[] = messages.filter(({kind}) => kind === 'E');
	if (errors.length > 0)
	{
		// The rest of a broken line only gets errors from the first one
		const first:LuaMessage[] = errors.filter(({start}, index) => index === 0 || errors[index - 1]!.start[0] !== start[0]);

		return first.map(({start, end, text}) => ({start: toOffset(start), end: toOffset(end), message: text, isError: true}));
	}

	// The second ones can make names that aren't visible in the code
	if (names.lua.length === 0 || /\b(_G|getfenv|setfenv|loadstring|require)\b/.test(code))
		return [];

	const all:Set<string> = new Set([...known, ...LUA_GLOBALS]);
	const texts:LuaMessage[] = messages.filter(({kind, text}) => kind === 'T' && !(known.has(text) && names.lua.concat(names.hscript).every(({name, args}) => name !== text || args !== undefined)));
	const missing:LuaMessage[] = messages.filter(({text, kind}) => kind !== 'T' && kind !== 'H' && !all.has(text) && !isQuoted(code, text));
	const words:Set<string> = getWords(code);
	missing.forEach(({text}) => words.delete(text));
	const candidates:Set<string> = new Set([...words, ...all]);

	return [
		...texts.map(({start, end}) => ({start: toOffset(start), end: toOffset(end), message: 'There is a ".." or "," missing before this text', isError: true})),
		...missing.map(({start, end, text, kind}) => createProblem(text, toOffset(start), toOffset(end), candidates,
			kind === 'C' ? `Shadow Engine and this file have no function "${text}"` : kind === 'R' ? `"${text}" is never set` : `"${text}" is never used`)),
		...findPropertyProblems(code, names)
	].filter(({isError, message}) => isError || !message.endsWith('is never used'));
}

/**
 * Like `getProperty('boyfrend.x')`. Objects can be from other scripts, so only the ones that look like another name count.
 */
function findPropertyProblems(code:string, {members}:ScriptNames):Problem[]
{
	if (!members?.game)
		return [];

	const known:Set<string> = new Set(members.game.map(({name}) => name));
	const problems:Problem[] = [];
	for (const match of code.matchAll(/\b(?:get|set)Property\s*\(\s*(['"])(\w+)(?=[.'"[])/g))
	{
		const name:string = match[2]!;
		const start:number = match.index + match[0].length - name.length;
		if (known.has(name) || code.split(match[1] + name).length > 2)
			continue;

		const similar:string | null = findSimilar(name, known);
		if (similar)
			problems.push({start, end: start + name.length, message: `"${name}" doesn't exist, did you mean "${similar}"?`, isError: false});
	}

	return problems;
}

/**
 * Other scripts can make a name for this one, it's written in quotes then.
 */
function isQuoted(code:string, name:string):boolean
{
	return code.includes(`'${name}'`) || code.includes(`"${name}"`);
}

/**
 * @param lua The file it's in, and what the rest of it has.
 */
export function findHScriptProblems(code:string, {error, names: used}:HScriptCheck, {hscript, members}:ScriptNames, lua?:{ shared:string[]; file:string }):Problem[]
{
	if (error)
		return [{...error, isError: true}];
	if (!members)
		return [];

	const game:string[] = (members.game ?? []).map(({name}) => name);
	// The state's own things work without `game`
	const all:Set<string> = new Set([...HSCRIPT_NAMES, ...hscript.map(({name}) => name), ...game, ...lua?.shared ?? []]);
	const missing:HScriptCheck['names'] = used.filter(({name, owner}) =>
	{
		const known:{ name:string }[] | undefined = owner === undefined ? undefined : members[owner];

		return !isQuoted(lua?.file ?? code, name) && (owner === undefined ? !all.has(name) : known !== undefined && !known.some((member) => member.name === name));
	});
	const words:Set<string> = getWords(code);
	missing.forEach(({name}) => words.delete(name));
	const candidates:Set<string> = new Set([...words, ...all]);

	return missing.map(({name, start, end, kind, owner}) =>
	{
		// The position is of the whole `game.name`, or of the text that a name is in
		let from:number = owner === undefined ? start : code.lastIndexOf(name, end - 1);
		if (code.slice(from, from + name.length) !== name)
			from = Math.max(0, code.search(new RegExp(`\\b${name}\\b`)));
		const others:Iterable<string> = owner === undefined ? candidates : members[owner]!.map((member) => member.name);

		return createProblem(name, from, from + name.length, others,
			kind === 'member' ? `${owner} has no "${name}"` : kind === 'read' ? `"${name}" doesn't exist` : `"${name}" is never used`);
	}).filter(({isError, message}) => isError || !message.endsWith('is never used'));
}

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
				problems.set(document.uri, found.map(({start, end, message, isError}) => new api.Diagnostic(
					new api.Range(document.positionAt(start), document.positionAt(end)),
					message,
					isError ? api.DiagnosticSeverity.Error : api.DiagnosticSeverity.Warning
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
