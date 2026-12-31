/**
 * Between the page and the worker with the extensions.
 */
export const CHANNEL:string = 'shadow-code-node';

export interface NodeOptions
{
	requestUrl:string;
	platform:string;
	root:string;
	userData:string;
	/**
	 * The variables of the computer when its programs can be started, null on phones.
	 */
	environment:Record<string, string> | null;
}

export type NodeMessage =
	| { type:'hello' }
	| { type:'options'; options:NodeOptions }
	| { type:'play'; id:string; sound:Uint8Array<ArrayBuffer> }
	| { type:'stop'; id:string }
	| { type:'ended'; id:string }
	/**
	 * What an extension can't do.
	 */
	| { type:'notice'; extension:string; text:string };
