import type { HScriptCheck } from '../bridge/protocol';
import { type EmbeddedHaxe, findAllHaxe, readHaxe } from './embeddedHaxe';
import { findHScriptProblems } from './hscriptProblems';
import { createProblem, describeCount, findMember, getWords, isQuoted, type Problem } from './problems';
import { findOwn, findSimilar, type ScriptNames } from './scriptNames';
import { type Argument, type Field, GAME, type Place, readArguments, type TypeTable } from './types';

/**
 * What the Luau of Shadow Engine has in them, hxluau adds the ones of LuaJIT.
 */
export const LUA_LIBRARIES:Record<string, readonly string[]> = {
	bit: ['arshift', 'band', 'bnot', 'bor', 'bswap', 'bxor', 'lshift', 'rol', 'ror', 'rshift', 'tobit', 'tohex'],
	bit32: ['arshift', 'band', 'bnot', 'bor', 'btest', 'bxor', 'byteswap', 'countlz', 'countrz', 'extract', 'lrotate', 'lshift', 'replace', 'rrotate', 'rshift'],
	buffer: ['copy', 'create', 'fill', 'fromstring', 'len', 'readbits', 'readf32', 'readf64', 'readi16', 'readi32', 'readi8', 'readstring', 'readu16', 'readu32', 'readu8', 'tostring', 'writebits', 'writef32', 'writef64', 'writei16', 'writei32', 'writei8', 'writestring', 'writeu16', 'writeu32', 'writeu8'],
	coroutine: ['close', 'create', 'isyieldable', 'resume', 'running', 'status', 'wrap', 'yield'],
	debug: ['gethook', 'getinfo', 'getlocal', 'getmetatable', 'getregistry', 'getupvalue', 'info', 'sethook', 'setmetatable', 'setupvalue', 'traceback'],
	io: ['close', 'flush', 'input', 'lines', 'open', 'output', 'popen', 'read', 'stderr', 'stdin', 'stdout', 'tmpfile', 'type', 'write'],
	jit: ['arch', 'flush', 'off', 'on', 'os', 'status', 'version', 'version_num'],
	math: ['abs', 'acos', 'asin', 'atan', 'atan2', 'ceil', 'clamp', 'cos', 'cosh', 'deg', 'e', 'exp', 'floor', 'fmod', 'frexp', 'huge', 'isfinite', 'isinf', 'isnan', 'ldexp', 'lerp', 'log', 'log10', 'map', 'max', 'min', 'modf', 'nan', 'noise', 'phi', 'pi', 'pow', 'rad', 'random', 'randomseed', 'round', 'sign', 'sin', 'sinh', 'sqrt', 'tan', 'tanh', 'tau'],
	os: ['clock', 'date', 'difftime', 'execute', 'exit', 'getenv', 'remove', 'rename', 'setlocale', 'time', 'tmpname'],
	package: ['config', 'cpath', 'loaded', 'path', 'preload', 'seeall'],
	string: ['byte', 'char', 'dump', 'find', 'format', 'gmatch', 'gsub', 'len', 'lower', 'match', 'pack', 'packsize', 'rep', 'reverse', 'split', 'sub', 'unpack', 'upper'],
	table: ['clear', 'clone', 'concat', 'create', 'find', 'foreach', 'foreachi', 'freeze', 'getn', 'insert', 'isfrozen', 'maxn', 'move', 'pack', 'remove', 'sort', 'unpack'],
	utf8: ['char', 'charpattern', 'codepoint', 'codes', 'len', 'offset'],
	vector: ['abs', 'angle', 'ceil', 'clamp', 'create', 'cross', 'dot', 'floor', 'lerp', 'magnitude', 'max', 'min', 'normalize', 'one', 'sign', 'zero']
};

const LUA_GLOBALS:string[] = ['_G', '_VERSION', 'arg', 'script', 'shared'];

export interface LuaMessage
{
	/**
	 * Counted from 0, the columns are in bytes.
	 */
	start:[number, number];
	end:[number, number];
	text:string;
	/**
	 * See native/luau/LuaCheck.h of the app.
	 */
	kind:'E' | 'C' | 'R' | 'W' | 'T' | 'H' | 'A' | 'P' | 'K' | 'D' | 'I';
}

interface Text
{
	argument:number;
	text:string;
	start:number;
	end:number;
}

interface Call
{
	name:string;
	/**
	 * A letter for each argument, see getKind there.
	 */
	kinds:string;
	start:number;
	end:number;
	texts:Text[];
	keys:Text[];
}

export function readLuaMessages(output:string):LuaMessage[]
{
	return [...output.matchAll(/^([ECRWTHAPKDI]) (\d+) (\d+) (\d+) (\d+) (.*)$/gm)].map(([, kind, line, column, endLine, endColumn, text]) => ({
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

	if (names.lua.length === 0)
		return [];

	const calls:Problem[] = [...findCallProblems(code, readCalls(messages, toOffset), names), ...findFieldProblems(messages, toOffset, names.isLuau)];
	// The second ones can make names that aren't visible in the code
	if (/\b(_G|getfenv|setfenv|loadstring|require)\b/.test(code))
		return calls;

	const all:Set<string> = new Set([...known, ...LUA_GLOBALS]);
	const texts:LuaMessage[] = messages.filter(({kind, text}) => kind === 'T' && !(known.has(text) && names.lua.concat(names.hscript).every(({name, args}) => name !== text || args !== undefined)));
	const missing:LuaMessage[] = messages.filter(({text, kind}) => 'CRW'.includes(kind) && !all.has(text) && !isQuoted(code, text));
	const words:Set<string> = getWords(code);
	missing.forEach(({text}) => words.delete(text));
	const candidates:Set<string> = new Set([...words, ...all]);

	return [
		...texts.map(({start, end}) => ({start: toOffset(start), end: toOffset(end), message: 'There is a ".." or "," missing before this text', isError: true})),
		...missing.map(({start, end, text, kind}) => createProblem(text, toOffset(start), toOffset(end), candidates,
			kind === 'C' ? `${names.engine} and this file have no function "${text}"` : kind === 'R' ? `"${text}" is never set` : null)).filter((problem) => problem !== null),
		...calls
	];
}

/**
 * Fields that the libraries of Lua, texts or the tables of the file don't have.
 */
function findFieldProblems(messages:LuaMessage[], toOffset:(position:[number, number])=>number, isLuau:boolean):Problem[]
{
	const own:Set<string> = new Set(messages.filter(({kind}) => kind === 'D').map(({text}) => text));

	return messages.flatMap(({kind, text, start, end}):Problem[] =>
	{
		const [, type, owner = '', separator, name = '']:string[] = kind === 'I' && /^([GTS?L])(\w*)([.:])(\w+)$/.exec(text) || [];
		if (!type || own.has(name))
			return [];

		const place:[number, number] = [toOffset(start), toOffset(end)];
		const library:readonly string[] | undefined = type === 'G' && separator === '.' ? LUA_LIBRARIES[owner] : undefined;
		if (library)
		{
			const similar:string | null = findSimilar(name, library, true);

			return library.includes(name) || !isLuau && !similar ? [] : [{start: place[0], end: place[1], message: `Lua has no "${owner}.${name}"${similar ? `, did you mean "${similar}"?` : ''}`, isError: true}];
		}

		// The other ones could come from another script
		const others:readonly string[] | null = separator === ':' ? type === 'T' ? null : LUA_LIBRARIES['string']! : type === 'T' ? [...own] : null;
		const similar:string | null = others && !others.includes(name) ? findSimilar(name, others, true) : null;

		return similar ? [{start: place[0], end: place[1], message: `"${name}" doesn't exist, did you mean "${similar}"?`, isError: false}] : [];
	});
}

function readCalls(messages:LuaMessage[], toOffset:(position:[number, number])=>number):Call[]
{
	const calls:Call[] = [];
	for (const {kind, text, start, end} of messages)
	{
		if (kind === 'A')
		{
			const [name = '', kinds = '']:string[] = text.split(' ');
			calls.push({name, kinds, start: toOffset(start), end: toOffset(end), texts: [], keys: []});
		}
		else if (kind === 'P' || kind === 'K')
		{
			const space:number = text.indexOf(' ');
			// Without the quotes
			const isQuote:boolean = kind === 'P';
			calls.at(-1)?.[isQuote ? 'texts' : 'keys'].push({argument: Number(text.slice(0, space)), text: text.slice(space + 1), start: toOffset(start) + (isQuote ? 1 : 0), end: toOffset(end) - (isQuote ? 1 : 0)});
		}
	}

	return calls;
}

/**
 * What a call has for each of its arguments that is an object of the game, or a part of one.
 */
const OBJECTS:Record<string, number> = {
	getProperty: 0, setProperty: 0, callMethod: 0,
	startTween: 1, doTweenX: 1, doTweenY: 1, doTweenAngle: 1, doTweenAlpha: 1, doTweenColor: 1, doTweenCircle: 1, doTweenPath: 1, doTweenShake: 1,
	setSpriteFilter: 0, removeSpriteFilter: 0, flickerObject: 0, stopFlicker: 0, makeLuaEffectSprite: 1
};

/**
 * What these make, by the tag in their first argument.
 */
export const MAKERS:Record<string, string> = {
	makeLuaSprite: 'psychlua.ModchartSprite', makeAnimatedLuaSprite: 'psychlua.ModchartSprite', makeLuaText: 'flixel.text.FlxText',
	makeLuaBackdrop: 'flixel.addons.display.FlxBackdrop', makeSkewedLuaSprite: 'flixel.addons.effects.FlxSkewedSprite', makeLuaTrail: 'objects.GhostTrail',
	makeLuaVisualizer: 'objects.VisualizerBars', makeLuaTypeText: 'psychlua.AddonFunctions.TypeText', makeLuaEmitter: 'flixel.effects.particles.FlxEmitter',
	makeLuaBar: 'flixel.ui.FlxBar', makeLuaImageBar: 'flixel.ui.FlxBar', makeLuaGradient: 'flixel.FlxSprite', makeLuaCanvas: 'flixel.FlxSprite',
	makeLuaPieDial: 'flixel.addons.display.FlxPieDial', makeLuaRadialGauge: 'flixel.addons.display.FlxRadialGauge',
	makeLuaSliceSprite: 'flixel.addons.display.FlxSliceSprite', makeLuaTiledSprite: 'flixel.addons.display.FlxTiledSprite',
	makeLuaClothSprite: 'flixel.addons.effects.FlxClothSprite', makeLuaEffectSprite: 'flixel.addons.effects.chainable.FlxEffectSprite',
	makeLuaArrow: 'flixel.addons.display.shapes.FlxShapeArrow', makeLuaLightning: 'flixel.addons.display.shapes.FlxShapeLightning',
	makeLuaDonut: 'flixel.addons.display.shapes.FlxShapeDonut', makeLuaGrid: 'flixel.addons.display.shapes.FlxShapeGrid'
};

function findCallProblems(code:string, calls:Call[], names:ScriptNames):Problem[]
{
	const {table}:ScriptNames = names;
	const functions:Map<string, Argument[]> = new Map();
	for (const {name, args, isGuess} of names.lua)
		if (args !== undefined && !isGuess && !functions.has(name))
			functions.set(name, readArguments(args));

	const tags:Map<string, string | null> = new Map();
	for (const {name, texts} of calls)
	{
		const tag:string | undefined = texts.find(({argument}) => argument === 0)?.text.replaceAll('.', '');
		if (tag && /^(make(?!Graphic)|create|setVar$)/.test(name))
			tags.set(tag, tags.has(tag) && tags.get(tag) !== (MAKERS[name] ?? null) ? null : MAKERS[name] ?? null);
	}

	return calls.flatMap((call) =>
	{
		const args:Argument[] | undefined = functions.get(call.name);
		const problems:Problem[] = args ? checkArguments(call, args) : [];
		if (table)
			problems.push(...checkObjects(code, call, table, tags));

		return problems;
	});
}

function checkArguments({name, kinds, start, end, texts}:Call, args:Argument[]):Problem[]
{
	const problems:Problem[] = [];
	const wrongCount:Pick<Problem, 'message' | 'isHint'> | null = describeCount(name, args, kinds.replace('+', '').length, kinds.endsWith('+'));
	if (wrongCount)
		problems.push({start, end, ...wrongCount, isError: false});

	for (const [index, {name: arg, type}] of args.entries())
	{
		const wrong:string | null = describeWrong(kinds[index], type, texts.find(({argument}) => argument === index)?.text);
		const text:Text | undefined = texts.find(({argument}) => argument === index);
		if (wrong)
			problems.push({start: text?.start ?? start, end: text?.end ?? end, message: `"${arg}" of ${name} has to be ${wrong}`, isError: false});
	}

	return problems;
}

/**
 * What it has to be when a value can't be right for a type.
 */
function describeWrong(kind:string | undefined, type:string | undefined, text:string | undefined):string | null
{
	if (!kind || !type || 'uz+'.includes(kind))
		return null;

	const isNumber:boolean = kind === 'n' || (kind === 's' && text !== undefined && text.trim() !== '' && !Number.isNaN(Number(text)));
	switch (type)
	{
		case 'Int':
		case 'Float':
			return isNumber || (kind === 's' && text === undefined) || kind === 'c' ? null : 'a number';
		case 'Bool':
			return 'b'.includes(kind) ? null : 'true or false';
		case 'String':
			return 'tfb'.includes(kind) ? 'a text' : null;
		case 'flixel.util.FlxColor':
			return kind === 's' && !isNumber ? 'a color, like getColorFromHex(\'FF0000\')' : null;
		default:
			return null;
	}
}

/**
 * Like the ones of getProperty('boyfriend.scale.x').
 */
function checkObjects(code:string, call:Call, table:TypeTable, tags:Map<string, string | null>):Problem[]
{
	const {name, kinds, texts, keys}:Call = call;
	const find = (argument:number):Text | undefined => texts.find((text) => text.argument === argument);
	const problems:Problem[] = [];
	const game:Place = {type: GAME, isClass: false};

	/**
	 * @return What's at the end of it, null when that isn't known.
	 */
	function follow({text, start}:Text, from:Place | null):{ field:Field | null; place:Place | null }
	{
		const nothing = {field: null, place: null};
		let steps:{ name:string; start:number }[] = Array.from(text.matchAll(/(?:^|\.)([^.[]+)|\[[^\]]*\]/g), (match) => match[1] === undefined ? {name: '[]', start: start + match.index} : {name: match[1], start: start + match.index + match[0].length - match[1].length});
		let place:Place | null = from;
		if (place === game && steps[0])
		{
			const first:string = steps[0].name;
			if (['game', 'this', 'instance'].includes(first) && steps.length > 1)
				steps = steps.slice(1);
			else if (tags.has(first))
			{
				place = table.toPlace(tags.get(first));
				steps = steps.slice(1);
			}
			else if (!table.getAll(game)!.has(first))
			{
				// It can be from another script, so only the ones that look like another name count
				const isAgain:boolean = code.split(new RegExp(`['"]${escape(first)}\\b`)).length > 2;
				const similar:string | null = isAgain || !/^\w+$/.test(first) ? null : findSimilar(first, [...table.getAll(game)!.keys(), ...tags.keys()]);
				if (similar)
					problems.push({start: steps[0].start, end: steps[0].start + first.length, message: `"${first}" doesn't exist, did you mean "${similar}"?`, isError: false});

				return nothing;
			}
		}
		if (!place)
			return nothing;

		const {missing, field, place: last} = table.follow(place, steps);
		if (missing && !missing.field)
		{
			const step = steps[missing.index]!;
			// Scripts can add things with setVar, but they are only at the start
			problems.push(findMember(step.name, step.start, missing.place, table));
		}

		return {field, place: last};
	}

	function findClass(argument:number):Place | null
	{
		const text:Text | undefined = find(argument);
		if (!text)
			return null;

		const found:string | null | undefined = table.findClass(text.text);
		if (found === null)
			problems.push(createProblem(text.text, text.start, text.end, table.classNames, `There is no class "${text.text}"`)!);

		return found ? {type: found, isClass: true} : null;
	}

	const checkValue = (argument:number, field:Field | null):void =>
	{
		const text:Text | undefined = find(argument);
		const wrong:string | null = field && describeWrong(kinds[argument], field.type, text?.text);
		if (wrong)
			problems.push({start: text?.start ?? call.start, end: text?.end ?? call.end, message: `"${field!.name}" has to be ${wrong}`, isError: false});
	};

	switch (name)
	{
		case 'getPropertyFromClass':
		case 'setPropertyFromClass':
		case 'callMethodFromClass':
		{
			const place:Place | null = findClass(0);
			const path:Text | undefined = find(1);
			if (place && path)
			{
				const {field} = follow(path, place);
				if (name === 'setPropertyFromClass')
					checkValue(2, field);
			}
			break;
		}
		case 'createInstance':
			findClass(1);
			break;
		case 'getPropertyFromGroup':
		case 'setPropertyFromGroup':
		{
			const group:Text | undefined = find(0);
			const path:Text | undefined = find(2);
			if (!group || !path)
				break;

			const {field, place} = follow(group, game);
			const items = place && !/^Array</.test(field?.type ?? '') ? table.follow(place, [{name: 'members'}, {name: '[]'}]) : field?.type ? table.follow({type: field.type, isClass: false}, [{name: '[]'}]) : null;
			if (items?.place)
			{
				const {field: value} = follow(path, items.place);
				if (name === 'setPropertyFromGroup')
					checkValue(3, value);
			}
			break;
		}
		default:
		{
			const object:Text | undefined = Object.hasOwn(OBJECTS, name) ? find(OBJECTS[name]!) : undefined;
			if (!object)
				break;

			const {field, place} = follow(object, game);
			if (name === 'setProperty')
				checkValue(1, field);
			else if (name === 'startTween' && place)
				keys.filter(({argument}) => argument === 2).forEach((key) => follow(key, place));
		}
	}

	return problems;
}

const escape = (text:string):string => text.replace(/[^\w\s]/g, '\\$&');
