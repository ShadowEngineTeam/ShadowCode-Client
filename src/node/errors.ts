export type Callback = (error:unknown, ...results:unknown[])=>void;

/**
 * Like the ones of Node, code looks at what they have.
 */
export function createError(code:string, message:string, more:object = {}):Error
{
	return Object.assign(new Error(`${code}: ${message}`), {code, errno: -2, ...more});
}

export function splitCallback(args:any[]):[args:any[], callback:Callback | null]
{
	const last:unknown = args.at(-1);

	return typeof last === 'function' ? [args.slice(0, -1), last as Callback] : [args, null];
}
