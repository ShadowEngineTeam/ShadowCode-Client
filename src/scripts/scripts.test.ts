import { expect, test } from 'vitest';
import { type Problem, findEmbeddedProblems, findHScriptProblems, findLuaProblems, readLuaMessages, toCharacter } from './checks';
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

const names:ScriptNames = {lua: [{name: 'makeLuaText', args: ''}], hscript: [{name: 'game'}, {name: 'Function_Stop'}], callbacks: [], members: {game: [{name: 'boyfriend'}]}};
const show = (problems:Problem[], code:string):string[] => problems.map(({start, end, isError}) => `${isError ? 'error' : 'warning'} ${code.slice(start, end)}`);

test('names that look like another one', () =>
{
	expect(findSimilar('introTmer', ['introTimer', 'intro'])).toBe('introTimer');
	expect(findSimilar('makeLuaTxet', ['makeLuaText'])).toBe('makeLuaText');
	expect(findSimilar('dad', ['bf', 'gf'])).toBe(null);
	expect(findSimilar('noteY9', ['noteX1', 'noteY1', 'note'])).toBe(null);
	expect(findSimilar('middleScroll', ['middlescroll'])).toBe('middlescroll');
});

test('missing names', () =>
{
	const lua:string = "é = 1\nintroTimer = 1\nif introTmer > 0 then somewhere() end\ngetProperty('boyfrend.x')";
	expect(show(findLuaProblems(lua, 'W 0 0 0 2 é\nR 2 3 2 12 introTmer\nC 2 22 2 31 somewhere\n', names, new Set(['makeLuaText'])), lua)).toEqual(['error introTmer', 'warning somewhere', 'warning boyfrend']);

	expect(show(findLuaProblems("local tag = 'a'\nf(tag'.x')", 'T 1 5 1 9 \n', names, new Set()), "local tag = 'a'\nf(tag'.x')")).toEqual(["error '.x'"]);
	expect(findLuaProblems("makeLuaText 'a'", "T 0 12 0 15 makeLuaText\n", names, new Set(['makeLuaText']))).toEqual([]);

	const hscript:string = 'var introTimer = 1;\nintroTmer = game.boyfrend;';
	expect(show(findHScriptProblems(hscript, {names: [
		{name: 'introTmer', start: 20, end: 29, kind: 'written'},
		{name: 'boyfrend', start: 32, end: 45, kind: 'member', owner: 'game'}
	]}, names), hscript)).toEqual(['error introTmer', 'error boyfrend']);

	const wrong:Problem[] = findHScriptProblems('return Function_Halt;', {names: [{name: 'Function_Halt', start: 7, end: 20, kind: 'read'}]}, names);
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
	const found:Problem[] = await findEmbeddedProblems(lua, 'H 0 12 0 27 \n', names, async () => ({names: [{name: 'boyfrend', start: 0, end: 13, kind: 'member', owner: 'game'}]}));
	expect(show(found, lua)).toEqual(['error boyfrend']);
});

test('explanations', () =>
{
	const all:Docs = docs;
	expect(describe({name: 'onCreate', args: ''}, 'lua', all, true)).toBe('```lua\nfunction onCreate()\n\t-- ...\nend\n```\n\nSet up sprites, tweens and state here.');
	expect(describe({name: 'makeLuaSprite', args: 'tag:String'}, 'lua', all, false)).toContain('- `tag`: `String` Unique sprite identifier');
	expect(describe({name: 'toString', args: ''}, 'lua', all, false)).toBe('```lua\ntoString()\n```');
	expect(describeArgument('makeLuaSprite', '?x:Float = 0', all)).toContain('Initial X position');

	const {lua, callbacks} = addDocs({lua: [{name: 'getRandomBool'}, {name: 'bpm'}], hscript: [], callbacks: [{name: 'onEvent', lua: 'a, b, c, d', hscript: 'a, b, c, d'}, {name: 'onBeatHit', lua: 'x'}]}, all);
	expect(lua).toEqual([{name: 'getRandomBool', args: ''}, {name: 'bpm'}]);
	expect(callbacks.find(({name}) => name === 'onEvent')?.lua).toBe('name, value1, value2, strumTime');
	expect(callbacks.find(({name}) => name === 'onBeatHit')?.lua).toBe('x');
	expect(callbacks.some(({name}) => name === 'onFocusLost')).toBe(true);
});
