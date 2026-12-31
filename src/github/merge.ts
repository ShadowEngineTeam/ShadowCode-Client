/**
 * What to do with a file that's here and on GitHub.
 *
 * @param base What both had after the last time, null when they never did.
 */
export function compare(local:string | null, remote:string | null, base:string | null):'same' | 'upload' | 'download' | 'ask'
{
	if (local === remote)
		return 'same';
	if (remote === null || remote === base)
		return local === null ? 'download' : 'upload';
	if (local === null || local === base)
		return 'download';

	return 'ask';
}

/**
 * Lists from both sides, with what was added or removed on each of them since the last time.
 */
export function mergeLists(local:string[], remote:string[], base:string[]):string[]
{
	return [...new Set([...remote.filter((entry) => local.includes(entry) || !base.includes(entry)), ...local.filter((entry) => remote.includes(entry) || !base.includes(entry))])].sort();
}
