import type { IWorkbenchConstructionOptions } from '@codingame/monaco-vscode-api/vscode/vs/workbench/browser/web.api';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';

/**
 * Where logins are kept, the browser would forget them. Only the user can read the folder of our data, see Util.getUserDataFolder.
 */
export function createSecretStorage(bridge:Bridge, {userData}:AppInfo):NonNullable<IWorkbenchConstructionOptions['secretStorageProvider']>
{
	const path:string = `${userData}/User/secrets.json`;
	const read = async ():Promise<Record<string, string>> =>
	{
		const content:Uint8Array | null = await bridge.request('fs.readFile', {path}).catch(() => null);

		return content ? JSON.parse(new TextDecoder().decode(content)) : {};
	};
	// They can come at the same time, and all are in one file
	let last:Promise<unknown> = Promise.resolve();
	const change = (run:(secrets:Record<string, string>)=>void):Promise<void> =>
	{
		const next:Promise<void> = last.then(async () =>
		{
			const secrets:Record<string, string> = await read();
			run(secrets);
			await bridge.request('fs.writeFile', {path, create: true, overwrite: true}, new TextEncoder().encode(JSON.stringify(secrets)));
		});
		last = next.catch(() => {});

		return next;
	};

	return {
		type: 'persisted',
		get: async (key) =>
		{
			await last;

			return (await read())[key];
		},
		set: (key, value) => change((secrets) => secrets[key] = value),
		delete: (key) => change((secrets) => delete secrets[key]),
		keys: async () => Object.keys(await read())
	};
}
