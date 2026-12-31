import type { TypeTable } from './types';

export interface ScriptName
{
	name:string;
	/**
	 * Missing for variables.
	 */
	args?:string;
	/**
	 * The arguments are only from the documentation, so there can be more.
	 */
	isGuess?:boolean;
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
 * Made from the code of the engine, see shadowcode/ScriptFunctions.hx there.
 */
export interface ScriptNames
{
	engine:string;
	/**
	 * Others have LuaJIT, with more in its libraries.
	 */
	isLuau:boolean;
	lua:ScriptName[];
	hscript:ScriptName[];
	callbacks:ScriptCallback[];
	/**
	 * What classes have in them. Older engines don't tell.
	 */
	table?:TypeTable;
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

/**
 * The name that was probably meant. Longer ones can have two mistakes.
 *
 * @param isMissing Whether it's sure that the name doesn't exist, short ones could be something else otherwise.
 */
export function findSimilar(name:string, others:Iterable<string>, isMissing:boolean = false):string | null
{
	if (name.length < 3)
		return null;

	let best:string | null = null;
	const isShort:boolean = !isMissing && name.length < 6;
	const letters:string = sortLetters(name);
	let least:number = name.length < 10 ? 1.5 : 2.5;
	for (const other of others)
	{
		if (other === name || Math.abs(other.length - name.length) >= least || isSeries(name, other))
			continue;
		// Too many of these are only one letter apart, but swapped ones are always a mistake
		if (isShort && letters !== sortLetters(other))
			continue;

		const distance:number = name.toLowerCase() === other.toLowerCase() ? 0 : getDistance(name, other);
		if (distance < least)
		{
			least = distance;
			best = other;
		}
	}

	return best;
}

const sortLetters = (text:string):string => [...text.toLowerCase()].sort().join('');

/**
 * Like note1 and note2, or posX, posY and pos.
 */
function isSeries(a:string, b:string):boolean
{
	const getEnd = (text:string):string => /([A-Z]?\d+|[a-z][A-Z])$/.exec(text)?.[0].slice(/\d$/.test(text) ? 0 : 1) ?? '';

	return getEnd(a).toLowerCase() !== getEnd(b).toLowerCase() && a.toLowerCase() !== b.toLowerCase();
}

/**
 * How many letters are missing, added, different or swapped.
 */
function getDistance(a:string, b:string):number
{
	let before:number[] = [];
	let last:number[] = Array.from({length: b.length + 1}, (_, i) => i);
	for (let i:number = 1; i <= a.length; i++)
	{
		const row:number[] = [i];
		for (let j:number = 1; j <= b.length; j++)
		{
			const isSame:boolean = a[i - 1] === b[j - 1];
			let value:number = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (isSame ? 0 : 1));
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
				value = Math.min(value, before[j - 2]! + 1);
			row.push(value);
		}
		before = last;
		last = row;
	}

	return last[b.length]!;
}
