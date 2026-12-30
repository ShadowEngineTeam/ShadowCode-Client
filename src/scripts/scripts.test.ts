import { expect, test } from 'vitest';
import { readLuaMessages, toCharacter } from './checks';
import { isScript } from './scriptFiles';
import { findCall, findOwn } from './scriptNames';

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
		{start: [2, 1], end: [2, 4], text: "Expected 'end'", isUnknownCall: false},
		{start: [0, 0], end: [0, 3], text: 'foo', isUnknownCall: true}
	]);
	expect(toCharacter('é = 1', 3)).toBe(2);
});
