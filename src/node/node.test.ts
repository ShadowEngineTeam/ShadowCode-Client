import { expect, test, vi } from 'vitest';

vi.mock('@codingame/monaco-vscode-api/vscode/vs/base/common/path', async () =>
{
	const {posix, win32} = await import('node:path' as string);

	return {posix, win32};
});
vi.stubGlobal('self', globalThis);

const {createModules} = await import('./modules');
const {createLoader} = await import('./packages');
const {readCommand} = await import('./commands');
const {findMissing, findOwnFiles} = await import('./support');

const encode = (text:string):Uint8Array => new TextEncoder().encode(text);

function run(contents:Record<string, string>, onRequest:(method:string, params:any)=>unknown = () => { throw Object.assign(new Error('missing'), {code: 'NotFound'}); }):{ exports:any; played:string[]; end:()=>void }
{
	const files = {
		path: '/ext',
		read: (path:string) => contents[path] === undefined ? null : encode(contents[path]),
		list: (path:string) =>
		{
			const names:string[] = Object.keys(contents).filter((name) => name.startsWith(`${path}/`)).map((name) => name.slice(path.length + 1));

			return names.length === 0 ? null : names.map((name) => ({name: name.split('/')[0]!, isFolder: name.includes('/')}));
		}
	};
	const played:string[] = [];
	const ends:(()=>void)[] = [];
	const node = createModules({requestUrl: '', platform: 'Linux', root: '/mod', userData: '/data'}, onRequest as never, files, {
		play(sound, onEnd)
		{
			played.push(new TextDecoder().decode(sound));
			ends.push(onEnd);

			return onEnd;
		}
	}, () => {});

	return {exports: createLoader(files, node.require, {process: node.process})('/ext/out/main'), played, end: () => ends.forEach((end) => end())};
}

test('an extension with several files plays its sound', async () =>
{
	const {exports, played, end} = run({
		'/ext/out/main.js': 'const {play} = require("./player"); exports.play = play; exports.settings = require("../settings.json");',
		'/ext/out/player.js': `const path = require('path'), fs = require('node:fs'), cp = require('child_process'), pick = require('pick');
			const file = path.join(__dirname, '..', 'sounds', 'fail.mp3');
			exports.play = (done) => fs.existsSync(file) && !fs.existsSync(file + 'x') && cp.execFile(pick(), [file], done);`,
		'/ext/node_modules/pick/package.json': '{"main": "lib"}',
		'/ext/node_modules/pick/lib/index.js': 'module.exports = () => { require("child_process").execSync("command -v mpg123"); return "mpg123"; }',
		'/ext/settings.json': '{"volume": 5}',
		'/ext/sounds/fail.mp3': 'faah'
	});
	expect(exports.settings.volume).toBe(5);
	const done:Promise<unknown> = new Promise((resolve) => exports.play(resolve));
	await vi.waitFor(() => expect(played).toEqual(['faah']));
	end();
	expect(await done).toBe(null);
});

test('programs that are missing fail like in Node', async () =>
{
	const {exports} = run({'/ext/out/main.js': `const cp = require('child_process');
		exports.missing = new Promise((resolve) => cp.exec('git status', resolve));
		exports.spawned = new Promise((resolve) => cp.spawn('git').on('error', resolve));
		try { cp.execSync('git'); } catch (error) { exports.now = error; }`});
	expect([(await exports.missing).code, (await exports.spawned).code, exports.now.code]).toEqual(['ENOENT', 'ENOENT', 'ENOENT']);
});

test('files', () =>
{
	const requests:string[] = [];
	const {exports} = run({'/ext/out/main.js': `const fs = require('fs');
		exports.read = fs.readFileSync('/mod/a.txt', 'utf8');
		exports.names = fs.readdirSync(__dirname);
		fs.writeFileSync('b.txt', 'hi');
		try { fs.writeFileSync(__filename, ''); } catch (error) { exports.error = error.code; }
		try { require('net'); } catch (error) { exports.net = error.code; }`}, (method, params) =>
	{
		requests.push(`${method} ${params.path}`);

		return method === 'fs.readFile' ? encode('text') : null;
	});
	expect(exports).toMatchObject({read: 'text', names: ['main.js'], error: 'EACCES', net: 'MODULE_NOT_FOUND'});
	expect(requests).toEqual(['fs.readFile /mod/a.txt', 'fs.writeFile /mod/b.txt']);
});

test('commands', () =>
{
	const isFile = (path:string):boolean => path === '/ext/a b.mp3';
	expect(readCommand(`powershell -c "$p.Open('/ext/a b.mp3'); $p.Play()"`, [], isFile)).toEqual({kind: 'sound', path: '/ext/a b.mp3'});
	expect(readCommand('aplay "/ext/a b.mp3" || paplay x', [], isFile).kind).toBe('sound');
	expect(readCommand('which git', [], isFile)).toEqual({kind: 'lookup', exists: false});
	expect(readCommand('git', ['status'], isFile)).toEqual({kind: 'unknown', program: 'git'});
});

test('what is missing', () =>
{
	const code:string = 'require("net"); require(\'node:worker_threads\'); require("fs"); require("./a"); require("stream/promises")';
	expect(findMissing(code)).toEqual(['net', 'stream/promises', 'worker_threads']);
	expect(findOwnFiles(code)).toEqual(['./a']);
});
