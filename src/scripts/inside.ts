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

/**
 * The same for the text in getProperty('boyfriend.sc').
 */
export function findInsideProperty(before:string, table:TypeTable):Map<string, Field> | null
{
	const path:string | undefined = /\b(?:[gs]etProperty|callMethod)\s*\(\s*['"]([\w.[\]]*)$/.exec(before)?.[1];
	if (path === undefined)
		return null;

	const game:Place = {type: GAME, isClass: false};
	const names:string[] = Array.from(path.slice(0, path.lastIndexOf('.') + 1).matchAll(/\w+(?![\w\]])|\[[^\]]*\]/g), ([name]) => name.startsWith('[') ? '[]' : name);
	if (['game', 'this', 'instance'].includes(names[0] ?? ''))
		names.shift();
	const place:Place | null = names.length === 0 ? game : table.follow(game, names.map((name) => ({name}))).place;

	return place && table.getAll(place);
}
