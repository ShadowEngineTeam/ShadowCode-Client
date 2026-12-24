import { expect, test } from 'vitest';
import { readMessages } from './buildMessages';

test('reads errors and warnings', () =>
{
	const output:string = [
		'source/Main.hx:10: characters 9-12 : Unknown identifier : abc',
		'C:/My Games/mod/source/Other.hx:3: characters 5 : Warning : (WDeprecated) Old',
		'source/Main.hx:4: lines 4-6 : Missing return: Int',
		'Something else'
	].join('\r\n');

	expect(readMessages(output)).toEqual([
		{path: 'source/Main.hx', startLine: 9, startColumn: 8, endLine: 9, endColumn: 11, isWarning: false, text: 'Unknown identifier : abc'},
		{path: 'C:/My Games/mod/source/Other.hx', startLine: 2, startColumn: 4, endLine: 2, endColumn: 4, isWarning: true, text: '(WDeprecated) Old'},
		{path: 'source/Main.hx', startLine: 3, startColumn: 0, endLine: 5, endColumn: 10000, isWarning: false, text: 'Missing return: Int'}
	]);
});

test('adds details to the message before them', () =>
{
	const output:string = 'a.hx:1: characters 1-2 : Int should be String\na.hx:1: characters 1-2 : ... For function argument \'x\'';

	expect(readMessages(output).map(({text}) => text)).toEqual(['Int should be String\nFor function argument \'x\'']);
});
