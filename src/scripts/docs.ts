import type { ScriptLanguage, ScriptName, ScriptNames } from './scriptNames';

interface FunctionDocs
{
	args:string;
	text:string;
	params:Record<string, string | undefined>;
	returns?:string;
	example?:string;
}

/**
 * From the documentation of Shadow Engine, `npm run docs` gets the newest.
 */
export interface Docs
{
	functions:Record<string, FunctionDocs>;
	callbacks:Record<string, { args:string; types?:string; text:string }>;
	variables:Record<string, { type?:string; text:string }>;
}

const find = <T>(entries:Record<string, T>, name:string):T | undefined => Object.hasOwn(entries, name) ? entries[name] : undefined;
const count = (args:string):number => args === '' ? 0 : args.split(',').length;

/**
 * The engine knows best what it has, and the documentation has the better names for it.
 */
export function addDocs(names:ScriptNames, docs:Docs):ScriptNames
{
	if (names.lua.length === 0)
		return names;

	const callbacks:ScriptNames['callbacks'] = names.callbacks.map((callback) =>
	{
		const args:string | undefined = find(docs.callbacks, callback.name)?.args;

		return args !== undefined && callback.lua !== undefined && count(args) === count(callback.lua) ? {...callback, lua: args} : callback;
	});
	const known:Set<string> = new Set(callbacks.map(({name}) => name));
	for (const [name, {args}] of Object.entries(docs.callbacks))
		if (/^on[A-Z]/.test(name) && !known.has(name))
			callbacks.push({name, lua: args, hscript: args});

	const lua:ScriptName[] = names.lua.map((entry) =>
	{
		const args:string | undefined = entry.args ?? find(docs.functions, entry.name)?.args;

		return args === undefined ? entry : {...entry, args, ...(entry.args === undefined ? {isGuess: true} : {})};
	});

	return {...names, lua, callbacks};
}

/**
 * What's shown next to a suggestion: how it's used, and what it does.
 */
export function describe({name, args, deprecated}:ScriptName, language:ScriptLanguage, docs:Docs, isCallback:boolean):string
{
	if (isCallback)
	{
		const known = find(docs.callbacks, name);
		const code:string = language === 'lua' ? `function ${name}(${args})\n\t-- ...\nend` : `function ${name}(${args})\n{\n\t// ...\n}`;

		return join([toBlock(code, language), known?.text ?? 'Called by Shadow Engine.']);
	}

	const known:FunctionDocs | undefined = args === undefined ? undefined : find(docs.functions, name);
	const variable = args === undefined ? find(docs.variables, name) : undefined;
	const params:string[] = Object.entries(known?.params ?? {}).map(([param, text]) => `- \`${param}\`: ${text}`);

	return join([
		toBlock(args === undefined ? `${name}${variable?.type ? `:${variable.type}` : ''}` : `${name}(${args})`, language),
		deprecated ? 'Only for old mods, there is a newer one.' : '',
		// The script can have the function already
		known?.text ?? variable?.text ?? (args === undefined ? undefined : find(docs.callbacks, name)?.text) ?? '',
		params.join('\n'),
		known?.returns ? `Returns ${known.returns}` : '',
		known?.example && language === 'lua' ? `Example:\n${toBlock(known.example, 'lua')}` : ''
	]);
}

/**
 * @param arg With its type, like `?x:Float = 0`.
 */
export function describeArgument(name:string, arg:string, docs:Docs):string
{
	return find(docs.functions, name)?.params[/^\??(\w+)/.exec(arg)?.[1] ?? ''] ?? '';
}

const toBlock = (code:string, language:string):string => `\`\`\`${language}\n${code}\n\`\`\``;

const join = ([code, ...rest]:string[]):string => [code, ...rest.filter((part) => part !== '')].join('\n\n');
