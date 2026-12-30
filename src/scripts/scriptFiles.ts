import type * as vscode from 'vscode';

/**
 * HScript has the same extension as Haxe, but none of its files has a type. Everything in the `source` folder of a mod is Haxe.
 */
export function isScript(root:string, document:Pick<vscode.TextDocument, 'fileName' | 'getText' | 'languageId'>):boolean
{
	if (document.languageId === 'hscript')
		return true;

	const path:string = document.fileName.replaceAll('\\', '/');
	if (document.languageId !== 'haxe' || !path.endsWith('.hx') || path.startsWith(`${root.replaceAll('\\', '/')}/source/`))
		return false;

	const code:string = document.getText().replace(/\/\*[^]*?\*\/|\/\/.*/g, '');

	return !/^\s*package\b|^\s*(@\S+\s+)*((private|extern|final|abstract|enum)\s+)*(class|interface|enum|typedef|abstract)\s+[A-Za-z_]/m.test(code);
}
