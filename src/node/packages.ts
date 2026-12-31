import { posix } from '@codingame/monaco-vscode-api/vscode/vs/base/common/path';
import type { ExtensionFiles } from './fileSystem';
import type { NodeModules } from './modules';

interface Require
{
	(name:string):unknown;
	resolve?:unknown;
	cache?:object;
	main?:Module | undefined;
	extensions?:object;
}

interface Module
{
	exports:unknown;
	id:string;
	filename:string;
	loaded:boolean;
	paths:string[];
	children:Module[];
	parent:null;
	require?:Require;
}

/**
 * Loads the code of an extension like Node does, it's allowed to have many files.
 */
export function createLoader(files:ExtensionFiles, node:NodeModules, getOther:(name:string)=>unknown = () => undefined):(path:string)=>unknown
{
	const provided = (name:string):unknown => getOther(name) ?? node.require(name);
	const globals:Record<string, unknown> = {
		...node.globals,
		// Code that isn't a module can't have the names of ours
		importNode: async (name:string) =>
		{
			const module:unknown = provided(name);

			return {...module as object, default: module};
		}
	};
	const loaded:Map<string, Module> = new Map();
	let main:Module | undefined;
	const read = (path:string):string | null =>
	{
		const content:Uint8Array | null = files.read(path);

		return content && new TextDecoder().decode(content);
	};

	/**
	 * The file behind a path without its ending, or a folder with a package.
	 */
	function find(path:string):[path:string, code:string] | null
	{
		for (const end of /\.(c?js|json)$/.test(path) ? ['', '.js'] : ['.js', '.cjs', '.json', ''])
		{
			const code:string | null = read(path + end);
			if (code !== null)
				return [path + end, code];
		}

		const manifest:string | null = read(`${path}/package.json`);
		const settings = manifest ? JSON.parse(manifest) : {};
		const main:string = getExport(settings.exports, '.') ?? settings.main ?? 'index.js';
		const entry:string = posix.join(path, main);
		for (const file of [entry, `${entry}.js`, `${entry}/index.js`])
		{
			const code:string | null = file === path ? null : read(file);
			if (code !== null)
				return [file, code];
		}

		return null;
	}

	function findPackage(name:string, from:string):[path:string, code:string] | null
	{
		for (let folder:string = from; folder.startsWith(files.path); folder = posix.dirname(folder))
		{
			const modules:string = posix.join(folder, 'node_modules');
			const [, owner, part]:string[] = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(name) as unknown as string[];
			const manifest:string | null = part ? read(posix.join(modules, owner!, 'package.json')) : null;
			const exported:string | undefined = manifest ? getExport(JSON.parse(manifest).exports, `.${part}`) : undefined;
			const found:[string, string] | null = find(exported ? posix.join(modules, owner!, exported) : posix.join(modules, name));
			if (found || folder === files.path)
				return found;
		}

		return null;
	}

	function createRequire(folder:string):Require
	{
		const require:Require = (name) =>
		{
			if (!name.startsWith('.') && !name.startsWith('/'))
			{
				// Like in Node, its own ones win. Looking for a package can need a lot of downloads.
				try
				{
					return provided(name);
				}
				catch (error)
				{
					const found:[string, string] | null = findPackage(name, folder);
					if (!found)
						throw error;

					return load(found);
				}
			}

			const found:[string, string] | null = find(posix.resolve(folder, name));
			if (!found)
				throw Object.assign(new Error(`Cannot find module '${name}'`), {code: 'MODULE_NOT_FOUND'});

			return load(found);
		};
		require.resolve = (name:string):string => (name.startsWith('.') ? find(posix.resolve(folder, name)) : findPackage(name, folder))?.[0] ?? name;
		require.cache = {};
		require.extensions = {};
		require.main = main;

		return require;
	}

	function load([path, code]:[string, string]):unknown
	{
		const known:Module | undefined = loaded.get(path);
		if (known)
			return known.exports;

		const module:Module = {exports: {}, id: path, filename: path, loaded: false, paths: [], children: [], parent: null};
		main ??= module;
		// Before it runs, files can need each other
		loaded.set(path, module);
		if (path.endsWith('.json'))
		{
			module.exports = JSON.parse(code);

			return module.exports;
		}

		const folder:string = posix.dirname(path);
		const require:Require = createRequire(folder);
		module.require = require;
		const names:string[] = Object.keys(globals);
		const run:Function = new Function('module', 'exports', 'require', '__filename', '__dirname', ...names, `${prepare(code)}\n//# sourceURL=${path}#vscode-extension`);
		try
		{
			run.call(module.exports, module, module.exports, require, path, folder, ...names.map((name) => globals[name]));
		}
		catch (error)
		{
			loaded.delete(path);
			throw error;
		}

		module.loaded = true;

		return module.exports;
	}
	node.setLoader((path) => createRequire(posix.dirname(path)));

	return (path) =>
	{
		const found:[string, string] | null = find(path);
		if (!found)
			throw new Error(`Cannot find ${path}`);

		return load(found);
	};
}

/**
 * The browser would look for them on the web.
 */
function prepare(code:string):string
{
	return code.replace(/^#!.*/, '').replace(/\bimport\((["'])(node:[\w/]+|fs|os|path|child_process|crypto|url|util|stream|http|https|zlib)\1\)/g, 'importNode($1$2$1)');
}

type Exported = string | null | undefined | Exported[] | { [name:string]:Exported };

/**
 * What a package.json says is behind a name.
 */
function getExport(exported:Exported, name:string):string | undefined
{
	if (exported && typeof exported === 'object' && !Array.isArray(exported) && Object.keys(exported).some((key) => key.startsWith('.')))
	{
		if (exported[name] !== undefined)
			return pick(exported[name]);

		for (const [key, value] of Object.entries(exported))
		{
			const [start, end]:string[] = key.split('*');
			if (end !== undefined && name.startsWith(start!) && name.endsWith(end))
				return pick(value)?.replaceAll('*', name.slice(start!.length, name.length - end.length));
		}

		return undefined;
	}

	return name === '.' ? pick(exported) : undefined;
}

function pick(exported:Exported):string | undefined
{
	if (typeof exported === 'string')
		return exported;
	if (Array.isArray(exported))
		return exported.map(pick).find((found) => found !== undefined);
	if (!exported)
		return undefined;

	for (const condition of ['node', 'require', 'default'])
	{
		const found:string | undefined = pick(exported[condition]);
		if (found)
			return found;
	}

	return undefined;
}
