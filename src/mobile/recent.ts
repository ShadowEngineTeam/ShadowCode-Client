import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';

export interface RecentFolder
{
	folder:string;
	/**
	 * Empty for folders that aren't mods.
	 */
	mod:string;
}

const MAX_RECENT:number = 8;

const getFile = (app:AppInfo):string => `${app.userData}/User/recent.json`;

/**
 * Folders that were opened before, the newest first.
 */
export async function getRecent(bridge:Bridge, app:AppInfo):Promise<RecentFolder[]>
{
	const saved:RecentFolder[] = await bridge.request('fs.readFile', {path: getFile(app)}).then((content) => JSON.parse(new TextDecoder().decode(content)), () => []);
	const exist:boolean[] = await Promise.all(saved.map(({folder}) => bridge.request('fs.stat', {path: folder}).then(({type}) => type === 'directory', () => false)));

	return saved.filter((_, index) => exist[index]);
}

export async function rememberRecent(bridge:Bridge, app:AppInfo, opened:RecentFolder):Promise<void>
{
	const folders:RecentFolder[] = [opened, ...(await getRecent(bridge, app)).filter(({folder}) => folder !== opened.folder)].slice(0, MAX_RECENT);
	await bridge.request('fs.writeFile', {path: getFile(app), create: true, overwrite: true}, new TextEncoder().encode(JSON.stringify(folders)));
}
