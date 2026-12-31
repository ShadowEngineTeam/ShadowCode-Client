import { MAKERS } from './luaProblems';
import { type Field, GAME, type Place, type Step, type TypeTable } from './types';

/**
 * What can come after a dot, null when that isn't known.
 *
 * @param before The line up to the cursor.
 */
export function findInside(before:string, code:string, table:TypeTable):Map<string, Field> | null
{
	const path:string | undefined = /((?:[A-Za-z_]\w*(?:\([^()]*\)|\[[^\]]*\])?\s*\.\s*)+)\w*$/.exec(before)?.[1];
	if (!path || /[\w)\]]\s*\.\s*$/.test(before.slice(0, before.length - path.length - /\w*$/.exec(before)![0].length)))
		return null;

	const place:Place | null = findPlace(path, code, table, 0);

	return place && table.getAll(place);
}

function findPlace(path:string, code:string, table:TypeTable, depth:number):Place | null
{
	const steps:Step[] = Array.from(path.matchAll(/([A-Za-z_]\w*)(\([^()]*\))?|\[[^\]]*\]/g), ([, name, args]) =>
		name === undefined ? {name: '[]'} : args === undefined ? {name} : {name, args: args.slice(1, -1).trim() === '' ? 0 : args.split(',').length});
	const [first, ...rest]:Step[] = steps;
	if (!first || depth > 5)
		return null;

	const game:Place = {type: GAME, isClass: false};
	let start:Place | null;
	const own:RegExpExecArray | null = new RegExp(`\\b(?:var|final)\\s+${first.name}\\s*(?::\\s*([\\w.<>, ]+?))?\\s*(?:;|=\\s*(?:new\\s+([\\w.]+)|([^;\\n]*)))`).exec(code) ?? new RegExp(`[(,]\\s*\\??${first.name}\\s*:\\s*([\\w.<>]+)`).exec(code);
	if (own && first.name !== 'game')
	{
		const type:string | undefined = own[1] ?? own[2];
		start = type ? table.toPlace(type) : own[3] ? findPlace(own[3], code, table, depth + 1) : null;
	}
	else if (first.name === 'game')
		start = game;
	else if (/^[A-Z]/.test(first.name))
	{
		const found:string | null | undefined = table.findClass(first.name);
		start = found ? {type: found, isClass: true} : null;
	}
	else
		start = table.follow(game, [first]).place;

	return start && (rest.length > 0 ? table.follow(start, rest).place : start);
}

const PATH:string = '["\']([\\w.[\\]]*)$';
const FIRST:string = '["\']([\\w.]+)["\']\\s*,\\s*';
const PROPERTY:RegExp = new RegExp(`\\b(?:[gs]etProperty|callMethod)\\s*\\(\\s*${PATH}`);
const TWEEN:RegExp = new RegExp(`\\b(?:startTween|doTween(?:X|Y|Angle|Alpha|Color|Circle|Path|Shake))\\s*\\(\\s*["'][^"']*["']\\s*,\\s*${PATH}`);
const FROM_CLASS:RegExp = new RegExp(`\\b(?:[gs]etProperty|callMethod)FromClass\\s*\\(\\s*${FIRST}${PATH}`);
const FROM_GROUP:RegExp = new RegExp(`\\b[gs]etPropertyFromGroup\\s*\\(\\s*${FIRST}[^,"']+,\\s*${PATH}`);
const FROM_SPRITE:RegExp = new RegExp(`\\b[gs]etPropertyLuaSprite\\s*\\(\\s*${FIRST}${PATH}`);

/**
 * The same for the texts of Lua functions, like getProperty('boyfriend.sc').
 *
 * @param code The whole script, for the sprites and texts that it makes.
 */
export function findInsideProperty(before:string, code:string, table:TypeTable):Map<string, Field> | null
{
	const game:Place = {type: GAME, isClass: false};
	const tags:Map<string, string> = new Map(Array.from(code.matchAll(/\b(make\w+)\s*\(\s*["']([^"'.]+)["']/g)).flatMap(([, name = '', tag = '']) => MAKERS[name] ? [[tag, MAKERS[name]]] : []));
	const follow = (path:string, from:Place):Place | null =>
	{
		const names:string[] = Array.from(path.matchAll(/\w+(?![\w\]])|\[[^\]]*\]/g), ([name]) => name.startsWith('[') ? '[]' : name);
		let start:Place | null = from;
		if (from === game && ['game', 'this', 'instance'].includes(names[0] ?? ''))
			names.shift();
		else if (from === game && tags.has(names[0] ?? ''))
			start = table.toPlace(tags.get(names.shift()!));

		return start && (names.length === 0 ? start : table.follow(start, names.map((name) => ({name}))).place);
	};

	let start:Place | null = game;
	let path:string | undefined = (PROPERTY.exec(before) ?? TWEEN.exec(before))?.[1];
	if (path === undefined)
	{
		const [fromClass, fromGroup, fromSprite] = [FROM_CLASS.exec(before), FROM_GROUP.exec(before), FROM_SPRITE.exec(before)];
		const type:string | null | undefined = fromClass && table.findClass(fromClass[1]!);
		start = type ? {type, isClass: true} : fromGroup ? follow(`${fromGroup[1]}[0]`, game) ?? follow(`${fromGroup[1]}.members[0]`, game) : fromSprite ? follow(fromSprite[1]!, game) : null;
		path = (fromClass ?? fromGroup ?? fromSprite)?.[2];
	}
	if (path === undefined || !start)
		return null;

	const parent:string = path.slice(0, path.lastIndexOf('.') + 1);
	const place:Place | null = follow(parent, start);
	const found:Map<string, Field> | null = place && table.getAll(place);
	if (!found)
		return null;

	const isMethod:boolean = /\bcallMethod(FromClass)?\s*\([^)]*$/.test(before);

	return new Map([
		...(parent === '' && start === game ? Array.from(tags.keys(), (name):[string, Field] => [name, {name}]) : []),
		// Only callMethod can use functions
		...[...found].filter(([, {args}]) => isMethod || args === undefined)
	]);
}

/**
 * Whether the cursor is in a text or a comment, there's no code to suggest then.
 *
 * @param before The line up to the cursor.
 */
export function isInText(before:string, isLua:boolean):boolean
{
	// Whole texts first, what's left of an open one stays
	const rest:string = before.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '');
	const open:string | undefined = /["'].*$/.exec(rest)?.[0];
	if (open === undefined || rest.slice(0, rest.length - open.length).includes(isLua ? '--' : '//'))
		return rest.includes(isLua ? '--' : '//');

	// '${like} this' has code in it
	return isLua || !open.startsWith("'") || !/\$\{[^}]*$/.test(open);
}
