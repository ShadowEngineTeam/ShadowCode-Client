export interface ScriptName
{
	name:string;
	/**
	 * Missing for variables.
	 */
	args?:string;
	deprecated?:boolean;
}

/**
 * What the engine calls in scripts. Lua and HScript can get other arguments.
 */
export interface ScriptCallback
{
	name:string;
	lua?:string;
	hscript?:string;
}

/**
 * Made from the code of the engine, see cppia/ScriptFunctions.hx there.
 */
export interface ScriptNames
{
	lua:ScriptName[];
	hscript:ScriptName[];
	callbacks:ScriptCallback[];
}

export type ScriptLanguage = 'lua' | 'hscript';

/**
 * The functions and variables that the script itself has.
 */
export function findOwn(code:string, language:ScriptLanguage):ScriptName[]
{
	const names:Map<string, ScriptName> = new Map();
	const clean:string = language === 'lua' ? code.replace(/--\[\[[^]*?\]\]|--.*/g, '') : code.replace(/\/\*[^]*?\*\/|\/\/.*/g, '');
	for (const [, name = '', args = ''] of clean.matchAll(/\bfunction\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/g))
		names.set(name, {name, args: args.trim()});
	for (const [, list = ''] of clean.matchAll(language === 'lua' ? /\blocal\s+(?!function\b)([\w \t,]+)/g : /\b(?:var|final)\s+(\w+)/g))
		for (const name of list.split(',').map((part) => part.trim()))
			if (/^[A-Za-z_]\w*$/.test(name) && !names.has(name))
				names.set(name, {name});

	return [...names.values()];
}

/**
 * The call the cursor is in, and which of its arguments.
 */
export function findCall(before:string):{ name:string; argument:number } | null
{
	let depth:number = 0;
	let argument:number = 0;
	// Commas and brackets in text don't count
	const code:string = before.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (text) => '_'.repeat(text.length));
	for (let i:number = code.length - 1; i >= 0; i--)
	{
		const character:string = code.charAt(i);
		if (')]}'.includes(character))
			depth++;
		else if ('([{'.includes(character))
		{
			if (depth-- > 0)
				continue;
			if (character !== '(')
			{
				// Inside of a table or array, that is one argument
				depth = 0;
				argument = 0;
				continue;
			}

			const [match, name]:string[] = /(?<![\w.:])([A-Za-z_]\w*)\s*$/.exec(code.slice(0, i)) ?? [];

			return name && !/\bfunction\s+$/.test(code.slice(0, i - match!.length)) ? {name, argument} : null;
		}
		else if (character === ',' && depth === 0)
			argument++;
	}

	return null;
}
