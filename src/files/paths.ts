import * as monaco from 'monaco-editor';

/**
 * Turns a file uri into the path the app understands, like C:/mods/test
 */
export function toNativePath(uri:{ path:string }):string
{
	return /^\/[a-z]:/i.test(uri.path) ? uri.path.slice(1) : uri.path;
}

export function toFileUri(path:string):monaco.Uri
{
	return monaco.Uri.file(path.replaceAll('\\', '/').replace(/(?<=.)\/+$/, ''));
}
