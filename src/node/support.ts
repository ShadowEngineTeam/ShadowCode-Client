export const SOUND:RegExp = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac)$/i;

/**
 * The parts of Node that extensions get, see modules.ts.
 */
export const MODULES:string[] = ['assert', 'buffer', 'child_process', 'crypto', 'events', 'fs', 'fs/promises', 'http', 'https', 'os', 'path', 'process', 'timers', 'url', 'util'];

/**
 * Everything else that Node has.
 */
const MISSING:string[] = ['async_hooks', 'cluster', 'dgram', 'diagnostics_channel', 'dns', 'http2', 'inspector', 'module', 'net', 'perf_hooks', 'readline', 'repl', 'sqlite', 'stream', 'string_decoder', 'tls', 'tty', 'v8', 'vm', 'worker_threads', 'zlib'];

/**
 * What code wants to have that isn't there.
 */
export function findMissing(code:string):string[]
{
	const wanted:string[] = Array.from(code.matchAll(/\brequire\(\s*["'](?:node:)?([\w/]+)["']\s*\)/g), (match) => match[1]!);

	return [...new Set(wanted.filter((name) => MISSING.includes(name.split('/')[0]!) && !MODULES.includes(name)))].sort();
}

/**
 * The other files of the extension that it loads.
 */
export function findOwnFiles(code:string):string[]
{
	return Array.from(code.matchAll(/\brequire\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g), (match) => match[1]!);
}
