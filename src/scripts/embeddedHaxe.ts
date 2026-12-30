/**
 * HScript inside of Lua, like `runHaxeCode([[ ... ]])`.
 */
export interface EmbeddedHaxe
{
	code:string;
	/**
	 * Where each character of `code` is in the file, and where it ends.
	 */
	offsets:number[];
}

const ESCAPES:Record<string, string> = {n: '\n', r: '\r', t: '\t'};

/**
 * @param text With its quotes or brackets.
 * @param start Where it is in the file.
 */
export function readHaxe(text:string, start:number):EmbeddedHaxe
{
	const open:string = /^(\[=*\[|["'])/.exec(text)?.[0] ?? '';
	const end:number = text.length - open.length;
	const isRaw:boolean = open.startsWith('[');
	let code:string = '';
	const offsets:number[] = [];
	for (let i:number = open.length; i < end; i++)
	{
		offsets.push(start + i);
		if (isRaw || text[i] !== '\\')
		{
			code += text[i];
			continue;
		}

		i++;
		code += ESCAPES[text[i]!] ?? text[i];
	}
	offsets.push(start + end);

	return {code, offsets};
}

/**
 * All of the HScript in a file, also while there are mistakes in it.
 */
export function findAllHaxe(lua:string):string
{
	return [...lua.matchAll(/\brunHaxeCode\s*\(?\s*(?:\[(=*)\[([^]*?)(?:\]\1\]|$)|"((?:[^"\\\n]|\\.)*)|'((?:[^'\\\n]|\\.)*))/g)].map(([, , long, double, single]) => long ?? double ?? single).join('\n');
}

/**
 * Whether the end of it is inside of HScript.
 */
export function endsInHaxe(before:string):boolean
{
	const start:RegExpMatchArray | undefined = [...before.matchAll(/\brunHaxeCode\s*\(?\s*(?:\[(=*)\[|(["']))/g)].at(-1);
	if (!start)
		return false;

	const rest:string = before.slice(start.index! + start[0].length);
	if (start[2])
		return new RegExp(`^(?:[^${start[2]}\\\\\\n]|\\\\.)*$`).test(rest);

	return !rest.includes(`]${start[1]}]`);
}
