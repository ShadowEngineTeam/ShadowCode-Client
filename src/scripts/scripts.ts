import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { registerChecks } from './checks';
import { endsInHaxe, findAllHaxe } from './embeddedHaxe';
import { isScript } from './scriptFiles';
import { type ScriptCallback, type ScriptLanguage, type ScriptName, type ScriptNames, findCall, findOwn } from './scriptNames';

/**
 * As far back as a call can start.
 */
const MAX_CALL_LINES:number = 30;

/**
 * The ones of Lua itself.
 */
const LUA_NAMES:ScriptName[] = [
	...['bit32', 'buffer', 'coroutine', 'math', 'os', 'string', 'table', 'utf8'].map((name) => ({name})),
	...Object.entries({
		assert: 'value, message', error: 'message, level', getmetatable: 'table', ipairs: 'table', next: 'table, index', pairs: 'table', pcall: 'function, ...', print: '...',
		rawequal: 'a, b', rawget: 'table, index', rawset: 'table, index, value', select: 'index, ...', setmetatable: 'table, metatable', tonumber: 'value, base', tostring: 'value',
		type: 'value', typeof: 'value', unpack: 'list, start, end', xpcall: 'function, handler, ...'
	}).map(([name, args]) => ({name, args}))
];

const KEYWORDS:Record<ScriptLanguage, string[]> = {
	lua: ['and', 'break', 'continue', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while'],
	hscript: ['break', 'case', 'catch', 'continue', 'default', 'do', 'else', 'false', 'final', 'for', 'function', 'if', 'import', 'in', 'is', 'new', 'null', 'public', 'return', 'static', 'switch', 'throw', 'true', 'try', 'var', 'while']
};

/**
 * Lua and HScript. Neither needs a language server, the engine says what they can use.
 */
export async function registerScripts(api:typeof vscode, bridge:Bridge, app:AppInfo):Promise<void>
{
	const fixLanguage = (document:vscode.TextDocument):void =>
	{
		if (document.languageId === 'haxe' && isScript(app.root, document))
			api.languages.setTextDocumentLanguage(document, 'hscript');
	};
	api.workspace.onDidOpenTextDocument(fixLanguage);
	api.workspace.textDocuments.forEach(fixLanguage);

	const names:ScriptNames = await loadNames(bridge, app);
	const {lua, hscript, callbacks, members}:ScriptNames = names;
	registerChecks(api, bridge, names, new Set([...lua, ...LUA_NAMES].map(({name}) => name)));
	const forLua:Providers = createProviders(api, 'lua', [...lua, ...LUA_NAMES], callbacks, {});
	const forHScript:Providers = createProviders(api, 'hscript', hscript, callbacks, members ?? {});
	const isInHaxe = (document:vscode.TextDocument, position:vscode.Position):boolean =>
		document.languageId === 'lua' && endsInHaxe(document.getText(new api.Range(new api.Position(0, 0), position)));

	registerProviders(api, 'hscript', () => forHScript);
	registerProviders(api, 'lua', (document, position) => isInHaxe(document, position) ? forHScript : forLua);
}

async function loadNames(bridge:Bridge, app:AppInfo):Promise<ScriptNames>
{
	try
	{
		return JSON.parse(new TextDecoder().decode(await bridge.request('fs.readFile', {path: app.scripts!})));
	}
	catch
	{
		// From an older engine
		return {lua: [], hscript: [], callbacks: []};
	}
}

interface Providers
{
	complete(document:vscode.TextDocument, position:vscode.Position):vscode.CompletionItem[];
	hover(document:vscode.TextDocument, position:vscode.Position):vscode.Hover | null;
	help(document:vscode.TextDocument, position:vscode.Position):vscode.SignatureHelp | null;
}

function registerProviders(api:typeof vscode, language:ScriptLanguage, choose:(document:vscode.TextDocument, position:vscode.Position)=>Providers):void
{
	api.languages.registerCompletionItemProvider(language, {provideCompletionItems: (document, position) => choose(document, position).complete(document, position)}, '.');
	api.languages.registerHoverProvider(language, {provideHover: (document, position) => choose(document, position).hover(document, position)});
	api.languages.registerSignatureHelpProvider(language, {provideSignatureHelp: (document, position) => choose(document, position).help(document, position)}, '(', ',');
}

function createProviders(api:typeof vscode, language:ScriptLanguage, names:ScriptName[], callbacks:ScriptCallback[], members:Record<string, ScriptName[]>):Providers
{
	const known:Map<string, ScriptName> = new Map(names.map((entry) => [entry.name, entry]));
	const calls:ScriptName[] = callbacks.filter((callback) => callback[language] !== undefined).map((callback) => ({name: callback.name, args: callback[language]}));
	const getOwn = (document:vscode.TextDocument):ScriptName[] =>
		findOwn(language === 'hscript' && document.languageId === 'lua' ? findAllHaxe(document.getText()) : document.getText(), language);
	const find = (document:vscode.TextDocument, name:string):ScriptName | undefined =>
		getOwn(document).find((entry) => entry.name === name) ?? known.get(name) ?? calls.find((entry) => entry.name === name);

	function createItem(entry:ScriptName, kind:vscode.CompletionItemKind, order:number):vscode.CompletionItem
	{
		const item:vscode.CompletionItem = new api.CompletionItem({label: entry.name, detail: entry.args === undefined ? '' : `(${entry.args})`}, kind);
		item.sortText = `${order}${entry.name}`;
		if (entry.deprecated)
			item.tags = [api.CompletionItemTag.Deprecated];
		if (entry.args !== undefined)
		{
			item.insertText = new api.SnippetString(entry.args ? `${entry.name}($0)` : `${entry.name}()`);
			if (entry.args)
				item.command = {command: 'editor.action.triggerParameterHints', title: ''};
		}

		return item;
	}

	/**
	 * Adds the whole function.
	 */
	function createCallback(entry:ScriptName, hasKeyword:boolean):vscode.CompletionItem
	{
		const item:vscode.CompletionItem = new api.CompletionItem({label: entry.name, detail: `(${entry.args})`, description: 'called by Shadow Engine'}, api.CompletionItemKind.Event);
		const start:string = `${hasKeyword ? '' : 'function '}${entry.name}(${entry.args})`;
		item.insertText = new api.SnippetString(language === 'lua' ? `${start}\n\t$0\nend` : `${start}\n{\n\t$0\n}`);
		item.sortText = `${hasKeyword ? 0 : 3}${entry.name}`;

		return item;
	}

	return {
		complete(document, position)
		{
			const before:string = document.lineAt(position).text.slice(0, position.character);
			const owner:string | undefined = /(?<![\w.])(?:(PlayState\.instance|FlxG\.state)|(\w+))\.\w*$/.exec(before)?.slice(1).map((name, index) => name && (index === 0 ? 'game' : name)).find((name) => name);
			const inside:ScriptName[] | undefined = owner === undefined || !Object.hasOwn(members, owner) ? undefined : members[owner];
			if (inside)
				return inside.map((entry) => createItem(entry, entry.args === undefined ? api.CompletionItemKind.Field : api.CompletionItemKind.Method, 0));
			// There is nothing known about what's in other objects
			if (/[.:]\s*\w*$/.test(before) || /(^|\s)(local|var|final|import)\s+[\w.]*$/.test(before))
				return [];

			const isCallback:boolean = /^\s*(\w+\s+)*function\s+\w*$/.test(before);
			if (isCallback)
				return calls.map((entry) => createCallback(entry, true));

			const {CompletionItemKind: Kind} = api;
			const own:ScriptName[] = getOwn(document);
			const ownNames:Set<string> = new Set(own.map(({name}) => name));
			const getKind = ({name, args}:ScriptName):vscode.CompletionItemKind => args !== undefined ? Kind.Function : /^[A-Z][a-z]\w*$/.test(name) && !name.startsWith('Function_') ? Kind.Class : Kind.Variable;

			return [
				...own.map((entry) => createItem(entry, getKind(entry), 0)),
				...names.filter(({name}) => !ownNames.has(name)).map((entry) => createItem(entry, getKind(entry), entry.deprecated ? 4 : 1)),
				...KEYWORDS[language].map((name) => createItem({name}, Kind.Keyword, 2)),
				...(/^\w*$/.test(before) ? calls.filter(({name}) => !ownNames.has(name)).map((entry) => createCallback(entry, false)) : [])
			];
		},
		hover(document, position)
		{
			const range:vscode.Range | undefined = document.getWordRangeAtPosition(position);
			const entry:ScriptName | undefined = range && find(document, document.getText(range));
			if (!entry || /[.:]\s*$/.test(document.lineAt(position).text.slice(0, range!.start.character)))
				return null;

			const text:vscode.MarkdownString = new api.MarkdownString().appendCodeblock(entry.args === undefined ? entry.name : `function ${entry.name}(${entry.args})`, 'haxe.type');
			if (entry.deprecated)
				text.appendMarkdown('\n\nOnly for old mods, there is a newer one.');
			else if (calls.includes(entry))
				text.appendMarkdown('\n\nCalled by Shadow Engine.');

			return new api.Hover(text, range);
		},
		help(document, position)
		{
			const call:{ name:string; argument:number } | null = findCall(document.getText(new api.Range(new api.Position(Math.max(0, position.line - MAX_CALL_LINES), 0), position)));
			const entry:ScriptName | undefined = call === null ? undefined : find(document, call.name);
			if (!entry?.args)
				return null;

			const signature:vscode.SignatureInformation = new api.SignatureInformation(`${entry.name}(${entry.args})`);
			signature.parameters = entry.args.split(/,\s*(?=\??[\w.]+(?::|,|$|\s*=))/).map((arg) => new api.ParameterInformation(arg));
			const help:vscode.SignatureHelp = new api.SignatureHelp();
			help.signatures = [signature];
			help.activeSignature = 0;
			help.activeParameter = Math.min(call!.argument, signature.parameters.length - 1);

			return help;
		}
	};
}
