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
const {downloadExtension} = await import('./files');

const encode = (text:string):Uint8Array => new TextEncoder().encode(text);

function run(contents:Record<string, string>, onRequest:(method:string, params:any, body?:Uint8Array)=>unknown = () => { throw Object.assign(new Error('missing'), {code: 'NotFound'}); }):{ exports:any; played:string[]; notices:string[]; end:()=>void }
{
	const files = {
		path: '/ext',
		disk: '/data/ext',
		read: (path:string) => contents[path] === undefined ? null : encode(contents[path]),
		list: (path:string) =>
		{
			const names:string[] = Object.keys(contents).filter((name) => name.startsWith(`${path}/`)).map((name) => name.slice(path.length + 1));

			return names.length === 0 ? null : names.map((name) => ({name: name.split('/')[0]!, isFolder: name.includes('/')}));
		}
	};
	const played:string[] = [];
	const notices:string[] = [];
	const ends:(()=>void)[] = [];
	const node = createModules({
		program: {options: {requestUrl: '', platform: 'Linux', root: '/mod', userData: '/data', environment: null}, extension: {location: '', name: 'test'}, script: '', args: [], env: {}, folder: '/mod'},
		request: onRequest as never,
		files,
		sounds: {
			play(sound, onEnd)
			{
				played.push(new TextDecoder().decode(sound));
				ends.push(onEnd);

				return onEnd;
			}
		},
		notice: (text) => notices.push(text),
		log: () => {}
	});

	return {notices, exports: createLoader(files, node)('/ext/out/main'), played, end: () => ends.forEach((end) => end())};
}

test('programs of the computer', () =>
{
	const isFile = (path:string):boolean => ['a.ogg', 'cli.js'].includes(path);
	expect(readCommand('git', ['add', 'a.ogg'], isFile, () => true).kind).toBe('unknown');
	expect(readCommand('git add a.ogg', [], isFile, () => true).kind).toBe('unknown');
	expect(readCommand('which git', [], isFile, () => true).kind).toBe('unknown');
	expect(readCommand('git', ['add', 'a.ogg'], isFile, (program) => program === 'git').kind).toBe('unknown');
	expect(readCommand('which git', [], isFile)).toEqual({kind: 'answer', code: 1, output: ''});
	expect(readCommand('C:\\Windows\\powershell.EXE', ['-c', "(New-Object Media.SoundPlayer 'a.ogg').PlaySync()"], isFile, () => true).kind).toBe('sound');
	expect(readCommand('node', ['cli.js'], isFile, () => true).kind).toBe('program');
});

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
		exports.missing = new Promise((resolve) => cp.exec('svn status', resolve));
		exports.spawned = new Promise((resolve) => cp.spawn('svn').on('error', resolve));
		try { cp.execSync('svn'); } catch (error) { exports.now = error; }`});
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
		try { require('nothing'); } catch (error) { exports.missing = error.code; }`}, (method, params) =>
	{
		requests.push(`${method} ${params.path}`);

		return method === 'fs.readFile' ? encode('text') : null;
	});
	expect(exports).toMatchObject({read: 'text', names: ['main.js'], error: 'EACCES', missing: 'MODULE_NOT_FOUND'});
	expect(requests).toEqual(['fs.readFile /mod/a.txt', 'fs.writeFile /mod/b.txt']);
});

test('commands', () =>
{
	const isFile = (path:string):boolean => path === '/ext/a b.mp3';
	expect(readCommand(`powershell -c "$p.Open('/ext/a b.mp3'); $p.Play()"`, [], isFile)).toEqual({kind: 'sound', path: '/ext/a b.mp3'});
	expect(readCommand('aplay "/ext/a b.mp3" || paplay x', [], isFile).kind).toBe('sound');
	expect(readCommand('git', ['add', 'a.ogg'], isFile, (program) => program === 'git').kind).toBe('unknown');
	expect(readCommand('which git', [], isFile)).toEqual({kind: 'answer', code: 1, output: ''});
	expect(readCommand('node', ['--inspect', '/ext/a b.mp3', 'x'], isFile)).toEqual({kind: 'program', script: '/ext/a b.mp3', args: ['x']});
	expect(readCommand('node -v', [], isFile)).toMatchObject({output: 'v22.0.0'});
	expect(readCommand('git', ['status'], isFile)).toEqual({kind: 'unknown', program: 'git'});
});

test('the same answers as Node', async () =>
{
	const real = (await import('node:module' as string)).createRequire(import.meta.url);
	const code:string = `
		const need = require;
		const crypto = need('crypto'), zlib = need('zlib'), path = need('path'), url = need('url'), util = need('util'), qs = need('querystring'), stream = need('stream'), net = need('net'), assert = need('assert'), readline = need('readline'), {once} = need('events');
		const all = {};
		for (const name of ['md5', 'sha1', 'sha256', 'sha512'])
			all[name] = [crypto.createHash(name).update('a').update(Buffer.from('é')).digest('hex'), crypto.createHmac(name, 'key').update('x').digest('base64')];
		all.pbkdf2 = crypto.pbkdf2Sync('p', 's', 10, 20, 'sha256').toString('hex');
		all.scrypt = crypto.scryptSync('p', 's', 16).toString('hex');
		all.zip = [zlib.gunzipSync(zlib.gzipSync('hello')).toString(), zlib.inflateSync(zlib.deflateSync('hello')).toString(), zlib.inflateRawSync(zlib.deflateRawSync(Buffer.from('hello'))).toString()];
		all.urls = ['https://user:pw@a.com:80/b/c?d=1&d=2#e', '/x?y', 'mailto:a@b.c', 'file:///a%20b'].map((text) => { const {href, ...parts} = url.parse(text); return [parts.protocol, parts.host, parts.hostname, parts.port, parts.pathname, parts.search, parts.path, parts.hash]; }).slice(0, 2);
		all.files = [url.fileURLToPath('file:///a%20b/c'), url.pathToFileURL('/a b#?').href, url.resolve('/a/b', '../c'), url.resolve('http://x.y/a/b', 'c')];
		all.format = [url.format({protocol: 'http', host: 'a.b', pathname: '/c', query: {d: 1}}), util.format('%s %d %j', 'a', 2, {b: 1}), util.inspect({a: [1, 'b']}), util.isDeepStrictEqual({a: [1]}, {a: [1]})];
		all.query = [qs.parse('a=1&b=2&a=3').a, qs.stringify({a: [1, 2], b: 'ü'})];
		all.ip = ['1.2.3.4', '::1', '1.2.3', 'x', '300.1.1.1', 'fe80::1:2'].map(net.isIP);
		all.asserts = [() => assert.strictEqual(1, 2), () => assert.deepStrictEqual({a: 1}, {a: 1}), () => assert(0)].map((run) => { try { run(); return 'fine'; } catch (error) { return error.code; } });
		all.promisify = typeof util.promisify(setTimeout);
		exports.result = (async () => {
			const parts = [];
			await stream.promises.pipeline(stream.Readable.from(['a', 'b']), new stream.Transform({transform(part, _, done) { done(null, part.toString().toUpperCase()); }}), async (source) => { for await (const part of source) parts.push(part.toString()); });
			all.parts = parts;
			all.lines = [];
			for await (const line of readline.createInterface({input: stream.Readable.from(['x\\ny', 'z\\n', 'end'])}))
				all.lines.push(line);
			const piped = stream.Readable.from([Buffer.from('hello')]).pipe(zlib.createGzip()).pipe(zlib.createGunzip());
			all.piped = '';
			for await (const part of piped) all.piped += part;
			const hash = stream.Readable.from(['abc']).pipe(crypto.createHash('sha1'));
			all.hash = (await once(hash, 'data'))[0].toString('hex');
			return JSON.parse(JSON.stringify(all));
		})();`;
	const expected:{ result?:Promise<object> } = {};
	new Function('require', 'exports', 'Buffer', code)(real, expected, real('buffer').Buffer);
	expect(await run({'/ext/out/main.js': code}).exports.result).toEqual(await expected.result);
});

test('all of the modules that Node has', async () =>
{
	const real:string[] = (await import('node:module' as string)).builtinModules.filter((name:string) => !name.startsWith('_') && !/^(inspector\/|node:|trace_events)/.test(name));
	const {exports} = run({'/ext/out/main.js': `exports.missing = ${JSON.stringify(real)}.filter((name) => { try { require('node:' + name); } catch { return true; } });`});
	expect(exports.missing).toEqual([]);
});

test('open files', () =>
{
	const disk:Record<string, Uint8Array> = {'/mod/a': encode('hello')};
	const {exports} = run({'/ext/out/main.js': `const fs = require('fs');
		let id = fs.openSync('a', 'r'); const buffer = Buffer.alloc(4);
		exports.read = [fs.readSync(id, buffer, 0, 4, null), buffer.toString(), fs.readSync(id, buffer), buffer.toString()]; fs.closeSync(id);
		id = fs.openSync('a', 'a'); fs.writeSync(id, ' you'); fs.closeSync(id);
		exports.stream = new Promise((resolve) => fs.createReadStream('a', {encoding: 'utf8', start: 1, end: 5}).on('data', resolve));
		exports.written = new Promise((resolve) => { const out = fs.createWriteStream('b'); out.write('1'); out.end('2'); out.on('finish', () => resolve(fs.readFileSync('b', 'utf8'))); });
		exports.missing = fs.promises.readFile('x').catch((error) => error.code);`}, (method, {path}, ...[body]) =>
	{
		if (method === 'fs.writeFile')
			disk[path] = body as Uint8Array;
		else if (!disk[path])
			throw Object.assign(new Error('missing'), {code: 'NotFound'});

		return method === 'fs.readFile' ? disk[path] : {type: 'file', size: disk[path]!.length, mtime: 0};
	});
	expect(exports.read).toEqual([4, 'hell', 1, 'oell']);

	return Promise.all([exports.stream, exports.written, exports.missing]).then((found) => expect(found).toEqual(['ello ', '12', 'ENOENT']));
});

test('packages with exports, and imports of modules of Node', async () =>
{
	const {exports} = run({
		'/ext/out/main.js': `exports.names = [require('@a/b'), require('@a/b/part'), require('@a/b/deep/x')]; exports.os = import('node:os').then((os) => typeof os.default.tmpdir); exports.main = require.main === module; exports.made = require('module').createRequire(__filename)('./other');`,
		'/ext/out/other.js': 'module.exports = 5;',
		'/ext/node_modules/@a/b/package.json': JSON.stringify({exports: {'.': {import: './no.mjs', require: './yes.cjs'}, './part': './p.js', './deep/*': {node: './d/*.js'}}}),
		'/ext/node_modules/@a/b/yes.cjs': 'module.exports = 1;', '/ext/node_modules/@a/b/p.js': 'module.exports = 2;', '/ext/node_modules/@a/b/d/x.js': 'module.exports = 3;'
	});
	expect([exports.names, await exports.os, exports.main, exports.made]).toEqual([[1, 2, 3], 'function', true, 5]);
});

test('connections fail, and the user is told', async () =>
{
	const {exports, notices} = run({'/ext/out/main.js': `exports.failed = new Promise((resolve) => require('net').connect(80).on('error', (error) => resolve(error.code)));`});
	expect(await exports.failed).toBe('EACCES');
	expect(notices).toHaveLength(1);
});

test('files of the store are downloaded', async () =>
{
	const start:string = 'https://store/unpkg/a/b/1/extension';
	const store:Record<string, string> = {'/': JSON.stringify(['out/', 'package.json', 'a%20b.mp3', 'x.map'].map((name) => `${start}/${name}`)), '/out/': JSON.stringify([`${start}/out/main.js`]), '/package.json': '{}', '/a%20b.mp3': 'faah', '/out/main.js': '1'};
	const {fetch} = globalThis;
	vi.stubGlobal('fetch', async (address:string) => new Response(store[address.slice(start.length)] ?? null, {status: store[address.slice(start.length)] === undefined ? 404 : 200}));
	const disk:Record<string, string> = {};
	const bridge = {async request(method:string, {path}:{ path:string }, body?:Uint8Array)
	{
		if (method === 'fs.writeFile')
			disk[path] = new TextDecoder().decode(body);
		else if (method === 'fs.delete')
			Object.keys(disk).forEach((name) => delete disk[name]);
	}} as never;
	const {files} = await downloadExtension(bridge, '/data', start, 'a.b-1');
	expect(files.sort()).toEqual(['a b.mp3', 'out/main.js', 'package.json']);
	expect(disk).toEqual({'/data/User/extensions/a.b-1/a b.mp3': 'faah', '/data/User/extensions/a.b-1/out/main.js': '1', '/data/User/extensions/a.b-1/package.json': '{}'});

	delete store['/out/main.js'];
	await expect(downloadExtension(bridge, '/data', start, 'a.b-1')).rejects.toThrow('404');
	expect(disk).toEqual({});
	store['/'] = JSON.stringify([`${start}/..%2Fx`]);
	await expect(downloadExtension(bridge, '/data', start, 'a.b-1')).rejects.toThrow('invalid');
	vi.stubGlobal('fetch', fetch);
});

test('TypeScript can copy the modules', () =>
{
	const {exports} = run({'/ext/out/main.js': `const copy = (from) => { const to = {}; for (const name of Object.getOwnPropertyNames(from)) if (name !== 'default') Object.defineProperty(to, name, {enumerable: true, get: () => from[name]}); return to; };
		const path = copy(require('path')), os = copy(require('os')), fs = copy(require('fs')), cp = copy(require('child_process')), util = copy(require('util'));
		exports.all = [path.join('a', '..', 'b'), path.posix.sep, typeof os.tmpdir, typeof fs.existsSync, typeof cp.spawn, typeof util.promisify];`});
	expect(exports.all).toEqual(['b', '/', 'function', 'function', 'function', 'function']);
});
