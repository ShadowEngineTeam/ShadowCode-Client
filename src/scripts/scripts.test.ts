import { expect, test } from 'vitest';
import { findHScriptProblems } from './hscriptProblems';
import { findInside, findInsideProperty, isInText } from './inside';
import { findTextNames } from './textNames';
import { findEmbeddedProblems, findLuaProblems, readLuaMessages, toCharacter } from './luaProblems';
import type { Problem } from './problems';
import { countArguments, readArguments, TypeTable } from './types';
import { addDocs, describe, describeArgument, type Docs } from './docs';
import docs from './docs.json';
import { endsInHaxe, findAllHaxe, readHaxe } from './embeddedHaxe';
import { isScript } from './scriptFiles';
import { type ScriptNames, findCall, findOwn, findSimilar } from './scriptNames';

const check = (fileName:string, code:string, languageId:string = 'haxe'):boolean => isScript('/mod', {fileName, languageId, getText: () => code});

test('scripts are told apart from Haxe', () =>
{
	expect(check('/mod/assets/song.hx', 'function onCreate() {}')).toBe(true);
	expect(check('/mod/assets/song.hx', '// class Old\n/* class Old */ var a = 1;')).toBe(true);
	expect(check('/mod/source/Tools.hx', 'function help() {}')).toBe(false);
	expect(check('C:\\other\\Main.hx', 'import a.B;\n\n@:keep\nprivate class Main {}')).toBe(false);
	expect(check('/other/import.hx', 'package a;')).toBe(false);
	expect(check('/mod/assets/song.lua', '', 'lua')).toBe(false);
});

test('names in the script', () =>
{
	expect(findOwn('local a, b = 1\nlocal function c(x, y) end\n-- local d', 'lua')).toEqual([{name: 'c', args: 'x, y'}, {name: 'a'}, {name: 'b'}]);
	expect(findOwn('var a:Int = 1;\nfunction b(c:Int) {}', 'hscript')).toEqual([{name: 'b', args: 'c:Int'}, {name: 'a'}]);
});

test('the call around the cursor', () =>
{
	expect(findCall("makeLuaText('a, (b', getText('c'), ")).toEqual({name: 'makeLuaText', argument: 2});
	expect(findCall('startTween("a", {x = 1, y = ')).toEqual({name: 'startTween', argument: 1});
	expect(findCall('function onCreate(')).toBe(null);
	expect(findCall('a.b(')).toBe(null);
	expect(findCall('makeLuaText("a")')).toBe(null);
});

test('Lua messages', () =>
{
	expect(readLuaMessages("E 2 1 2 4 Expected 'end'\nC 0 0 0 3 foo\n")).toEqual([
		{start: [2, 1], end: [2, 4], text: "Expected 'end'", kind: 'E'},
		{start: [0, 0], end: [0, 3], text: 'foo', kind: 'C'}
	]);
	expect(toCharacter('é = 1', 3)).toBe(2);
});

const names:ScriptNames = {engine: 'Shadow Engine', isLuau: true, lua: [{name: 'makeLuaText', args: ''}], hscript: [{name: 'game'}, {name: 'Function_Stop'}], callbacks: [], table: new TypeTable({
	classes: {PlayState: 'states.PlayState', FlxSprite: 'flixel.FlxSprite'},
	states: ['states.PlayState'],
	types: {
		'states.PlayState': {fields: [['boyfriend', 'objects.Character'], ['notes', 'flixel.group.FlxGroup.FlxTypedGroup<objects.Note>'], ['score', 'Int'], ['addCharacter', null, 'name:String, type:Int, ?x:Float']], statics: [['instance', 'states.PlayState']]},
		'objects.Character': {parent: 'flixel.FlxSprite', fields: [['curCharacter', 'String'], ['playAnim', null, 'name:String, ?force:Bool']]},
		'objects.Note': {parent: 'flixel.FlxSprite', fields: [['noteData', 'Int']]},
		'flixel.FlxSprite': {fields: [['scale', 'flixel.math.FlxPoint'], ['visible', 'Bool'], ['alpha', 'Float']]},
		'flixel.math.Base': {fields: [['x', 'Float'], ['y', 'Float']]},
		'flixel.group.FlxGroup.FlxTypedGroup': {fields: [['members', 'Array<T>'], ['length', 'Int']]}
	},
	aliases: {'flixel.math.FlxPoint': 'flixel.math.Base'},
	names: ['states.PlayState', 'objects.Character', 'objects.Note', 'flixel.FlxSprite', 'flixel.math.FlxPoint']
})};
const show = (problems:Problem[], code:string):string[] => problems.map(({start, end, isError}) => `${isError ? 'error' : 'warning'} ${code.slice(start, end)}`);

test('names that look like another one', () =>
{
	expect(findSimilar('introTmer', ['introTimer', 'intro'])).toBe('introTimer');
	expect(findSimilar('makeLuaTxet', ['makeLuaText'])).toBe('makeLuaText');
	expect(findSimilar('dad', ['bf', 'gf'])).toBe(null);
	expect(findSimilar('alhpa', ['alpha'])).toBe('alpha');
	expect(findSimilar('clone', ['close'])).toBe(null);
	expect(findSimilar('noteY9', ['noteX1', 'noteY1', 'note'])).toBe(null);
	expect(findSimilar('middleScroll', ['middlescroll'])).toBe('middlescroll');
});

test('missing names', () =>
{
	const lua:string = "é = 1\nintroTimer = 1\nif introTmer > 0 then somewhere() end\ngetProperty('boyfrend.x')";
	expect(show(findLuaProblems(lua, 'W 0 0 0 2 é\nR 2 3 2 12 introTmer\nC 2 22 2 31 somewhere\nA 3 0 3 11 getProperty s\nP 3 12 3 24 0 boyfrend.x\n', names, new Set(['makeLuaText'])), lua)).toEqual(['error introTmer', 'warning somewhere', 'warning boyfrend']);

	expect(show(findLuaProblems("local tag = 'a'\nf(tag'.x')", 'T 1 5 1 9 \n', names, new Set()), "local tag = 'a'\nf(tag'.x')")).toEqual(["error '.x'"]);
	expect(findLuaProblems("makeLuaText 'a'", "T 0 12 0 15 makeLuaText\n", names, new Set(['makeLuaText']))).toEqual([]);

	const hscript:string = 'var introTimer = 1;\nintroTmer = game.boyfrend;';
	const nothing = {names: [], chains: [], variables: [], imports: [], created: []};
	expect(show(findHScriptProblems(hscript, {content: {...nothing, names: [{name: 'introTmer', start: 20, end: 29, kind: 'written'}], chains: [[{name: 'game', end: 36}, {name: 'boyfrend', end: 45}]]}}, names), hscript)).toEqual(['error introTmer', 'error boyfrend']);

	const wrong:Problem[] = findHScriptProblems('return Function_Halt;', {content: {...nothing, names: [{name: 'Function_Halt', start: 7, end: 20, kind: 'read'}]}}, names);
	expect(wrong).toEqual([{start: 7, end: 20, message: '"Function_Halt" doesn\'t exist, there is only Function_Stop', isError: true}]);
});

test('HScript in Lua', async () =>
{
	expect(readHaxe('[=[a]=]', 5)).toEqual({code: 'a', offsets: [8, 9]});
	expect(readHaxe("'a\\'b'", 0)).toEqual({code: "a'b", offsets: [1, 2, 4, 5]});
	expect(findAllHaxe('runHaxeCode([[var a;]]) runHaxeCode("var b;")')).toBe('var a;\nvar b;');
	expect(endsInHaxe('runHaxeCode([[\nvar a')).toBe(true);
	expect(endsInHaxe("runHaxeCode('game.")).toBe(true);
	expect(endsInHaxe('runHaxeCode([[a]])\nmake')).toBe(false);
	expect(endsInHaxe('runHaxeCode("a", make')).toBe(false);

	const lua:string = "runHaxeCode('game.boyfrend')";
	const found:Problem[] = await findEmbeddedProblems(lua, 'H 0 12 0 27 \n', names, async () => ({content: {names: [], chains: [[{name: 'game', end: 4}, {name: 'boyfrend', end: 13}]], variables: [], imports: [], created: []}}));
	expect(show(found, lua)).toEqual(['error boyfrend']);
});

test('explanations', () =>
{
	const all:Docs = docs;
	expect(describe({name: 'onCreate', args: ''}, 'lua', all, true)).toBe('```lua\nfunction onCreate()\n\t-- ...\nend\n```\n\nSet up sprites, tweens and state here.');
	expect(describe({name: 'makeLuaSprite', args: 'tag:String'}, 'lua', all, false)).toContain('- `tag`: `String` Unique sprite identifier');
	expect(describe({name: 'toString', args: ''}, 'lua', all, false)).toBe('```lua\ntoString()\n```');
	expect(describeArgument('makeLuaSprite', '?x:Float = 0', all)).toContain('Initial X position');

	const {lua, callbacks} = addDocs({engine: 'Shadow Engine', isLuau: true, lua: [{name: 'getRandomBool'}, {name: 'bpm'}], hscript: [], callbacks: [{name: 'onEvent', lua: 'a, b, c, d', hscript: 'a, b, c, d'}, {name: 'onBeatHit', lua: 'x'}]}, all);
	expect(lua).toEqual([{name: 'getRandomBool', args: '', isGuess: true}, {name: 'bpm'}]);
	expect(callbacks.find(({name}) => name === 'onEvent')?.lua).toBe('name, value1, value2, strumTime');
	expect(callbacks.find(({name}) => name === 'onBeatHit')?.lua).toBe('x');
	expect(callbacks.some(({name}) => name === 'onFocusLost')).toBe(true);
});

test('arguments', () =>
{
	expect(readArguments('a:Int, ?b:Map<Int, Bool>, c:Float = 1, ...d:Int').map(({name, type, isOptional}) => [name, type, isOptional])).toEqual([['a', 'Int', false], ['b', 'Map<Int, Bool>', true], ['c', 'Float', true], ['d', 'Int', true]]);
	expect(countArguments('a:Int, ?b:Int')).toEqual([1, 2]);
	expect(countArguments('')).toEqual([0, 0]);
});

/**
 * Like the app says it, for calls on one line with only texts and numbers.
 */
function toOutput(code:string):string
{
	const lines:string[] = [];
	for (const call of code.matchAll(/(\w+)\(([^)]*)\)/g))
	{
		const args:RegExpMatchArray[] = [...call[2]!.matchAll(/'([^']*)'|[\w.]+/g)];
		const at = (start:number, text:string):string => `0 ${start} 0 ${start + text.length}`;
		lines.push(`A ${at(call.index, call[1]!)} ${call[1]} ${args.map(([text]) => text!.startsWith("'") ? 's' : /^\d/.test(text!) ? 'n' : text === 'true' ? 'b' : 'u').join('')}`);
		args.forEach((arg, index) => arg[1] !== undefined && lines.push(`P ${at(call.index + call[1]!.length + 1 + arg.index!, arg[0]!)} ${index} ${arg[1]}`));
	}

	return lines.join('\n');
}

test('properties in Lua', () =>
{
	const all:ScriptNames = {...names, lua: [
		{name: 'getProperty', args: 'variable:String, ?allowMaps:Bool = false'}, {name: 'setProperty', args: 'variable:String, value:Dynamic'}, {name: 'makeLuaText', args: 'tag:String, text:String = \'\', width:Int = 0'},
		{name: 'setPropertyFromGroup', args: 'obj:String, index:Int, variable:Dynamic, value:Dynamic'}, {name: 'getPropertyFromClass', args: 'classVar:String, variable:String'}
	]};
	const check = (code:string):string[] => findLuaProblems(code, toOutput(code), all, new Set()).map(({start, end, message}) => `${code.slice(start, end)}: ${message}`);

	expect(check("getProperty('boyfriend.scale.x') setProperty('game.boyfriend.alpha', 0.5) setPropertyFromGroup('notes', 1, 'noteData', 2)")).toEqual([]);
	expect(check("getProperty('boyfriend.scale.z')")).toEqual(['z: Base has no "z"']);
	expect(check("getProperty('boyfriend.visble')")).toEqual(['visble: "visble" doesn\'t exist, did you mean "visible"?']);
	expect(check("setProperty('boyfriend.visible', 'yes')")).toEqual(['yes: "visible" has to be true or false']);
	expect(check("setPropertyFromGroup('notes', 1, 'noteDta', 2)")).toEqual(['noteDta: "noteDta" doesn\'t exist, did you mean "noteData"?']);
	expect(check("getPropertyFromClass('states.PlayState', 'instance.score') getPropertyFromClass('states.PlayStat', 'x')")).toEqual(['states.PlayStat: "states.PlayStat" doesn\'t exist, did you mean "states.PlayState"?']);
	expect(check("makeLuaText('a', 'b', 'wide') getProperty()")).toEqual(['wide: "width" of makeLuaText has to be a number', 'getProperty: getProperty also needs "variable"']);
	expect(check("getProperty('someTag.x') getProperty('boyfriend', true, 3)")).toEqual(['getProperty: getProperty only has 2 arguments: "variable", "allowMaps"']);
});

test('types in HScript', () =>
{
	const content = {names: [], chains: [], variables: [], imports: [], created: []};
	const step = (text:string):{ name:string; end:number; args?:number }[] =>
	{
		let end:number = 0;

		return text.split('.').map((part) =>
		{
			end = end + part.length + (end === 0 ? 0 : 1);
			const [, name = '', args] = /^(\w+)(?:\((.*)\))?$/.exec(part)!;

			return {name, end, ...(args === undefined ? {} : {args: args === '' ? 0 : args.split(',').length})};
		});
	};
	const check = (code:string, more:object = {}):string[] => findHScriptProblems(code, {content: {...content, chains: [step(code)], ...more}}, names).map(({start, end, message}) => `${code.slice(start, end)}: ${message}`);

	expect(check('game.boyfriend.playAnim(a,b)')).toEqual([]);
	expect(check('boyfriend.playAnim()')).toEqual(['playAnim: playAnim also needs "name"']);
	expect(check('PlayState.instance.boyfriend.visbile')).toEqual(['visbile: "visbile" doesn\'t exist, did you mean "visible"?']);
	expect(check('bg.scale.q', {variables: [{name: 'bg', type: 'FlxSprite'}]})).toEqual(['q: Base has no "q"']);
	expect(check('bg.scale.q', {variables: [{name: 'bg'}]})).toEqual([]);
	expect(check('bf.curCharacer', {variables: [{name: 'bf', chain: step('game.boyfriend')}]})).toEqual(['curCharacer: "curCharacer" doesn\'t exist, did you mean "curCharacter"?']);
	expect(check('a.b', {variables: [{name: 'a', chain: step('a.b')}]})).toEqual([]);
	expect(check('FlxSprit', {chains: [], created: [{name: 'FlxSprit', start: 0, args: 0}]})).toEqual(['FlxSprit: "FlxSprit" doesn\'t exist, did you mean "FlxSprite"?']);
});

test('what comes after a dot', () =>
{
	const table:TypeTable = names.table!;
	const show = (before:string, code:string = ''):string[] => [...findInside(before, code, table)?.keys() ?? []];
	expect(show('game.boyfriend.scale.')).toEqual(['x', 'y']);
	expect(show('	bg.sc', 'var bg:FlxSprite = null;')).toContain('scale');
	expect(show('PlayState.')).toEqual(['instance']);
	expect(show('unknown.')).toEqual([]);
	expect([...findInsideProperty("getProperty('boyfriend.scale.", '', table)!.keys()]).toEqual(['x', 'y']);
	expect(findInsideProperty("setProperty('bo", '', table)!.has('boyfriend')).toBe(true);
});

test('fields that Lua and its own tables don\'t have', () =>
{
	const code:string = 'local cfg = {speed = 1, names = {}}\ncfg.late = 2\nfunction onUpdate(elapsed)\n\tnCase2 = math.rndom(1,3)\n\tnCase = math.random(1,3)\n\tlocal n = string.frmat(\'%d\', nCase) .. ("x"):uper() .. n:lowr() .. n:foo()\n\ttable.insrt(cfg.names, cfg.speeed + cfg.late + os.clok())\n\tprint(cfg.speed, os.exit, math.huge)\nend\n';
	// What the app answers for it
	const output:string = 'A 7 1 7 6 print uuu\nD 0 0 9 0 speed\nD 0 0 9 0 names\nD 1 4 1 8 late\nI 3 15 3 20 Gmath.rndom\nI 4 14 4 20 Gmath.random\nI 5 18 5 23 Gstring.frmat\nI 5 46 5 50 ?:uper\nI 5 58 5 62 Gn:lowr\nI 5 70 5 73 Gn:foo\nI 6 7 6 12 Gtable.insrt\nI 6 17 6 22 Tcfg.names\nI 6 28 6 34 Tcfg.speeed\nI 6 41 6 45 Tcfg.late\nI 6 51 6 55 Gos.clok\nI 7 11 7 16 Tcfg.speed\nI 7 21 7 25 Gos.exit\nI 7 32 7 36 Gmath.huge\nC 7 1 7 6 print\nR 3 10 3 14 math\nR 4 9 4 13 math\nR 5 11 5 17 string\nR 5 56 5 57 n\nR 5 68 5 69 n\nR 6 1 6 6 table\nR 6 48 6 50 os\nR 7 18 7 20 os\nR 7 27 7 31 math\nW 3 1 3 7 nCase2\n';
	expect(findLuaProblems(code, output, {...names, lua: [{name: 'x'}]}, new Set(['onUpdate', 'nCase', 'nCase2', 'print'])).filter(({message}) => !message.includes('never set')).map(({start, end, message}) => `${code.slice(start, end)}: ${message}`)).toEqual([
		'rndom: Lua has no "math.rndom", did you mean "random"?', 'frmat: Lua has no "string.frmat", did you mean "format"?', 'uper: "uper" doesn\'t exist, did you mean "upper"?',
		'lowr: "lowr" doesn\'t exist, did you mean "lower"?', 'insrt: Lua has no "table.insrt", did you mean "insert"?', 'speeed: "speeed" doesn\'t exist, did you mean "speed"?', 'clok: Lua has no "os.clok", did you mean "clock"?'
	]);
});

test('no code is suggested in texts', () =>
{
	const inside:string[] = ['list.push([sprite, shader.getFloat("amp', "a = 'it", 'x("a", "b', '// any', 'trace("a\\"b', 'a = "x"; // it\'s'];
	const outside:string[] = ['list.push([sprite, shader.getFloat("amp"), an', "trace('health: ${heal", 'an', "x('a', b"];
	expect(inside.filter((text) => !isInText(text, false))).toEqual([]);
	expect(outside.filter((text) => isInText(text, false))).toEqual([]);
	expect([isInText('makeLuaText("a', true), isInText('-- make', true), isInText('make', true)]).toEqual([true, true, false]);
});

test('names that fit into texts', async () =>
{
	const shaders = async ():Promise<string[]> => ['uniform float amp, speed;\nuniform vec2 size;\nuniform highp float list[4];\nuniform sampler2D noise;\nuniform vec4 openfl_ColorMultiplierv;'];
	const find = async (before:string, language:'lua' | 'hscript', code:string = ''):Promise<string[]> => (await findTextNames(before, code, language, shaders)).map(({name}) => name);
	expect(await find('shader.getFloat("a', 'hscript')).toEqual(['amp', 'speed']);
	expect(await find('shader.setFloatArray("', 'hscript')).toEqual(['size', 'list']);
	expect(await find('setShaderFloat("tag", "', 'lua')).toEqual(['amp', 'speed']);
	expect(await find('getVar("', 'hscript', 'setVar("score", 1); setVar("score", 2); setVar("name", "")')).toEqual(['score', 'name']);
	expect(await find('addLuaSprite("', 'lua', 'makeLuaSprite("bg", "")')).toEqual(['bg']);
	expect(await find('trace("', 'hscript', 'setVar("score", 1)')).toEqual([]);
});
