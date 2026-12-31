import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';
import { registerChecks } from './checks';
import { endsInHaxe, findAllHaxe } from './embeddedHaxe';
import { isScript } from './scriptFiles';
import { addDocs, type Docs, describe, describeArgument } from './docs';
import { findInside, findInsideProperty, isInText } from './inside';
import { findTextNames } from './textNames';
import { type EngineTypes, type Field, toScriptNames, TypeTable } from './types';
import { type ScriptCallback, type ScriptLanguage, type ScriptName, type ScriptNames, findCall, findOwn } from './scriptNames';

/**
 * As far back as a call can start.
 */
const MAX_CALL_LINES:number = 30;

/**
 * The ones of Lua itself.
 */
const LUA_NAMES:ScriptName[] = [
	...['bit', 'bit32', 'buffer', 'coroutine', 'debug', 'io', 'jit', 'math', 'os', 'package', 'string', 'table', 'utf8'].map((name) => ({name})),
	...Object.entries({
		assert: 'value, message', collectgarbage: 'option, value', dofile: 'path', error: 'message, level', getmetatable: 'table', ipairs: 'table', load: 'code, name, mode, env', loadfile: 'path', loadstring: 'code, name', next: 'table, index', pairs: 'table', pcall: 'function, ...', print: '...',
		rawequal: 'a, b', rawget: 'table, index', rawset: 'table, index, value', require: 'name', select: 'index, ...', setmetatable: 'table, metatable', tonumber: 'value, base', tostring: 'value',
		type: 'value', typeof: 'value', unpack: 'list, start, end', xpcall: 'function, handler, ...'
	}).map(([name, args]) => ({name, args}))
];

const KEYWORDS:Record<ScriptLanguage, string[]> = {
	lua: ['and', 'break', 'continue', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while'],
	hscript: ['break', 'case', 'catch', 'continue', 'default', 'do', 'else', 'false', 'final', 'for', 'function', 'if', 'import', 'in', 'is', 'new', 'null', 'public', 'return', 'static', 'switch', 'throw', 'true', 'try', 'var', 'while']
};

/**
 * Whole blocks for the keywords.
 */
const TEMPLATES:Record<ScriptLanguage, Record<string, string>> = {
	lua: {
		if: 'if ${1:condition} then\n\t$0\nend',
		'if else': 'if ${1:condition} then\n\t$2\nelse\n\t$0\nend',
		for: 'for ${1:i} = ${2:0}, ${3:3} do\n\t$0\nend',
		'for pairs': 'for ${1:key}, ${2:value} in pairs(${3:table}) do\n\t$0\nend',
		while: 'while ${1:condition} do\n\t$0\nend',
		function: 'function ${1:name}($2)\n\t$0\nend',
		'local function': 'local function ${1:name}($2)\n\t$0\nend'
	},
	hscript: {
		if: 'if (${1:condition})\n{\n\t$0\n}',
		'if else': 'if (${1:condition})\n{\n\t$2\n}\nelse\n{\n\t$0\n}',
		for: 'for (${1:i} in ${2:0}...${3:4})\n{\n\t$0\n}',
		'for each': 'for (${1:item} in ${2:list})\n{\n\t$0\n}',
		while: 'while (${1:condition})\n{\n\t$0\n}',
		function: 'function ${1:name}($2)\n{\n\t$0\n}',
		switch: 'switch (${1:value})\n{\n\tcase ${2:0}:\n\t\t$0\n}'
	}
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

	const docs:Docs = (await import('./docs.json')).default;
	const names:ScriptNames = addDocs(await loadNames(bridge, app), docs);
	const {lua, hscript, callbacks, table}:ScriptNames = names;
	registerChecks(api, bridge, names, new Set([...lua, ...LUA_NAMES].map(({name}) => name)));
	const forLua:Providers = createProviders(api, 'lua', [...lua, ...LUA_NAMES], callbacks, docs, table);
	const forHScript:Providers = createProviders(api, 'hscript', hscript, callbacks, docs, table);
	const isInHaxe = (document:vscode.TextDocument, position:vscode.Position):boolean =>
		document.languageId === 'lua' && endsInHaxe(document.getText(new api.Range(new api.Position(0, 0), position)));

	registerProviders(api, 'hscript', () => forHScript);
	registerProviders(api, 'lua', (document, position) => isInHaxe(document, position) ? forHScript : forLua);
}

const isClassScript = (code:string):boolean => /^\s*(?:\w+\s+)*class\s+[A-Z]\w*/m.test(code);

const SHADER_TIME:number = 3000;
let shaders:Promise<string[]> | null = null;

/**
 * Kept for a moment, every letter asks for them.
 */
function readShaders(api:typeof vscode):Promise<string[]>
{
	if (!shaders)
	{
		shaders = (async () =>
		{
			const files:vscode.Uri[] = await api.workspace.findFiles('**/*.{frag,vert}', undefined, 200);

			return await Promise.all(files.map(async (file) => new TextDecoder().decode(await api.workspace.fs.readFile(file))));
		})().catch(() => []);
		setTimeout(() => shaders = null, SHADER_TIME);
	}

	return shaders;
}

async function loadNames(bridge:Bridge, app:AppInfo):Promise<ScriptNames>
{
	try
	{
		const {engine = 'Shadow Engine', isLuau = true, lua, hscript, callbacks, ...types}:ScriptNames & Partial<EngineTypes> = JSON.parse(new TextDecoder().decode(await bridge.request('fs.readFile', {path: app.scripts!})));

		return {engine, isLuau, lua, hscript, callbacks, ...(types.types ? {table: new TypeTable(types as EngineTypes)} : {})};
	}
	catch
	{
		// From an older engine
		return {engine: 'The engine', isLuau: true, lua: [], hscript: [], callbacks: []};
	}
}

interface Providers
{
	complete(document:vscode.TextDocument, position:vscode.Position):Promise<vscode.CompletionItem[]>;
	/**
	 * Adds the explanation, only for the one that is selected.
	 */
	resolve(item:vscode.CompletionItem):vscode.CompletionItem;
	hover(document:vscode.TextDocument, position:vscode.Position):vscode.Hover | null;
	help(document:vscode.TextDocument, position:vscode.Position):vscode.SignatureHelp | null;
}

function registerProviders(api:typeof vscode, language:ScriptLanguage, choose:(document:vscode.TextDocument, position:vscode.Position)=>Providers):void
{
	let last:Providers | undefined;
	api.languages.registerCompletionItemProvider(language, {
		provideCompletionItems(document, position)
		{
			last = choose(document, position);

			return last.complete(document, position);
		},
		resolveCompletionItem: (item) => last?.resolve(item) ?? item
	}, '.', '\'', '"');
	api.languages.registerHoverProvider(language, {provideHover: (document, position) => choose(document, position).hover(document, position)});
	api.languages.registerSignatureHelpProvider(language, {provideSignatureHelp: (document, position) => choose(document, position).help(document, position)}, '(', ',');
}

function createProviders(api:typeof vscode, language:ScriptLanguage, names:ScriptName[], callbacks:ScriptCallback[], docs:Docs, table?:TypeTable):Providers
{
	const known:Map<string, ScriptName> = new Map(names.map((entry) => [entry.name, entry]));
	const calls:ScriptName[] = callbacks.filter((callback) => callback[language] !== undefined).map((callback) => ({name: callback.name, args: callback[language]}));
	const getOwn = (document:vscode.TextDocument):ScriptName[] =>
		findOwn(language === 'hscript' && document.languageId === 'lua' ? findAllHaxe(document.getText()) : document.getText(), language);
	const find = (document:vscode.TextDocument, name:string):ScriptName | undefined =>
		getOwn(document).find((entry) => entry.name === name) ?? known.get(name) ?? calls.find((entry) => entry.name === name);

	const state:ScriptName[] = language === 'hscript' && table ? toScriptNames(table.getMainState()).filter(({name}) => !name.startsWith('_') && !known.has(name)) : [];

	const explained:WeakMap<vscode.CompletionItem, ScriptName> = new WeakMap();
	const isCallback = (entry:ScriptName):boolean => calls.includes(entry);
	const explain = (entry:ScriptName):vscode.MarkdownString => new api.MarkdownString(describe(entry, language, docs, isCallback(entry)));

	function createItem(entry:ScriptName, kind:vscode.CompletionItemKind, order:number):vscode.CompletionItem
	{
		const item:vscode.CompletionItem = new api.CompletionItem({label: entry.name, detail: entry.args === undefined ? '' : `(${entry.args})`}, kind);
		item.sortText = `${order}${entry.name}`;
		if (kind !== api.CompletionItemKind.Keyword)
			explained.set(item, entry);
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
		const item:vscode.CompletionItem = new api.CompletionItem({label: entry.name, detail: `(${entry.args})`, description: 'callback'}, api.CompletionItemKind.Event);
		explained.set(item, entry);
		const start:string = `${hasKeyword ? '' : 'function '}${entry.name}(${entry.args})`;
		item.insertText = new api.SnippetString(language === 'lua' ? `${start}\n\t$0\nend` : `${start}\n{\n\t$0\n}`);
		item.sortText = `${hasKeyword ? 0 : 3}${entry.name}`;

		return item;
	}

	function createTemplate(name:string, text:string):vscode.CompletionItem
	{
		const item:vscode.CompletionItem = new api.CompletionItem({label: name, description: 'template'}, api.CompletionItemKind.Snippet);
		item.insertText = new api.SnippetString(text);
		item.documentation = new api.MarkdownString().appendCodeblock(text.replace(/\$\{\d:(\w+)\}/g, '$1').replace(/\$\d/g, '...'), language);
		item.sortText = `2${name}`;

		return item;
	}

	return {
		resolve(item)
		{
			const entry:ScriptName | undefined = explained.get(item);
			if (entry)
				item.documentation = explain(entry);

			return item;
		},
		async complete(document, position)
		{
			const before:string = document.lineAt(position).text.slice(0, position.character);
			const isText:boolean = isInText(before, language === 'lua');
			const inside:Map<string, Field> | null = !table || isText && language !== 'lua' ? null : language === 'lua' ? findInsideProperty(before, document.getText(), table) : findInside(before, document.getText(), table);
			if (inside)
				return toScriptNames(inside).map((entry) => createItem(language === 'lua' ? {name: entry.name} : entry, entry.args === undefined ? api.CompletionItemKind.Field : api.CompletionItemKind.Method, entry.name.startsWith('_') ? 1 : 0));
			if (isText)
				return (await findTextNames(before, document.getText(), language, () => readShaders(api), table?.wholeNames)).map(({name, type}) =>
				{
					const item:vscode.CompletionItem = new api.CompletionItem({label: name, ...(type ? {description: type} : {})}, api.CompletionItemKind.Variable);
					// Classes have dots in their names
					item.range = new api.Range(position.translate(0, -/[\w.]*$/.exec(before)![0].length), position);

					return item;
				});
			// There is nothing known about what's in other objects
			if ( /[.:]\s*\w*$/.test(before) || /(^|\s)(local|var|final|import)\s+[\w.]*$/.test(before))
				return [];

			if (/^\s*(\w+\s+)*function\s+\w*$/.test(before))
				return calls.map((entry) => createCallback(entry, true));

			const {CompletionItemKind: Kind} = api;
			const own:ScriptName[] = getOwn(document);
			const ownNames:Set<string> = new Set(own.map(({name}) => name));
			const getKind = ({name, args}:ScriptName):vscode.CompletionItemKind => args !== undefined ? Kind.Function : /^[A-Z][a-z]\w*$/.test(name) && !name.startsWith('Function_') ? Kind.Class : Kind.Variable;

			return [
				...own.map((entry) => createItem(entry, getKind(entry), 0)),
				...names.filter(({name}) => !ownNames.has(name)).map((entry) => createItem(entry, getKind(entry), entry.deprecated ? 4 : 1)),
				// The state's own things work without `game`, but not inside of classes
				...(isClassScript(document.getText()) ? [] : state.filter(({name}) => !ownNames.has(name)).map((entry) => createItem(entry, entry.args === undefined ? Kind.Field : Kind.Method, 2))),
				...Object.entries(TEMPLATES[language]).map(([name, text]) => createTemplate(name, text)),
				...KEYWORDS[language].filter((name) => !Object.hasOwn(TEMPLATES[language], name)).map((name) => createItem({name}, Kind.Keyword, 2)),
				...(/^\w*$/.test(before) ? calls.filter(({name}) => !ownNames.has(name)).map((entry) => createCallback(entry, false)) : [])
			];
		},
		hover(document, position)
		{
			const range:vscode.Range | undefined = document.getWordRangeAtPosition(position);
			const entry:ScriptName | undefined = range && find(document, document.getText(range));
			if (!entry || /[.:]\s*$/.test(document.lineAt(position).text.slice(0, range!.start.character)))
				return null;

			return new api.Hover(explain(entry), range);
		},
		help(document, position)
		{
			const call:{ name:string; argument:number } | null = findCall(document.getText(new api.Range(new api.Position(Math.max(0, position.line - MAX_CALL_LINES), 0), position)));
			const entry:ScriptName | undefined = call === null ? undefined : find(document, call.name);
			if (!entry?.args)
				return null;

			const signature:vscode.SignatureInformation = new api.SignatureInformation(`${entry.name}(${entry.args})`);
			signature.parameters = entry.args.split(/,\s*(?=\??[\w.]+(?::|,|$|\s*=))/).map((arg) => new api.ParameterInformation(arg, new api.MarkdownString(describeArgument(entry.name, arg, docs))));
			const help:vscode.SignatureHelp = new api.SignatureHelp();
			help.signatures = [signature];
			help.activeSignature = 0;
			help.activeParameter = Math.min(call!.argument, signature.parameters.length - 1);

			return help;
		}
	};
}
