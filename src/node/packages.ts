import { posix } from '@codingame/monaco-vscode-api/vscode/vs/base/common/path';
import type { ExtensionFiles } from './modules';

type Require = (name:string)=>unknown;

/**
 * Loads the code of an extension like Node does, it's allowed to have many files.
 */
export function createLoader(files:ExtensionFiles, provided:(name:string)=>unknown, globals:Record<string, unknown>):(path:string)=>unknown
{
	const loaded:Map<string, { exports:unknown }> = new Map();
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
		const main:string = manifest ? JSON.parse(manifest).main ?? 'index.js' : 'index.js';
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
			const found:[string, string] | null = find(posix.join(folder, 'node_modules', name));
			if (found || folder === files.path)
				return found;
		}

		return null;
	}

	function load([path, code]:[string, string]):unknown
	{
		const known:{ exports:unknown } | undefined = loaded.get(path);
		if (known)
			return known.exports;

		const module:{ exports:unknown; id:string; filename:string } = {exports: {}, id: path, filename: path};
		// Before it runs, files can need each other
		loaded.set(path, module);
		if (path.endsWith('.json'))
		{
			module.exports = JSON.parse(code);

			return module.exports;
		}

		const folder:string = posix.dirname(path);
		const require:Require & { resolve?:unknown; cache?:object } = (name) =>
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

		const names:string[] = Object.keys(globals);
		const run:Function = new Function('module', 'exports', 'require', '__filename', '__dirname', ...names, `${code.replace(/^#!.*/, '')}\n//# sourceURL=${path}#vscode-extension`);
		try
		{
			run.call(module.exports, module, module.exports, require, path, folder, ...names.map((name) => globals[name]));
		}
		catch (error)
		{
			loaded.delete(path);
			throw error;
		}

		return module.exports;
	}

	return (path) =>
	{
		const found:[string, string] | null = find(path);
		if (!found)
			throw new Error(`Cannot find ${path}`);

		return load(found);
	};
}
