import type * as vscode from 'vscode';

/**
 * The line after an if or a function gets indented. A { there belongs one level back, below its start.
 */
export function moveBracesBack(api:typeof vscode):void
{
	api.workspace.onDidChangeTextDocument(({document, contentChanges, reason}) =>
	{
		const editor:vscode.TextEditor | undefined = api.window.activeTextEditor;
		const change:vscode.TextDocumentContentChangeEvent | undefined = contentChanges[0];
		if (reason !== undefined || contentChanges.length !== 1 || !change || !['haxe', 'hscript'].includes(document.languageId) || editor?.document !== document)
			return;

		const {line}:vscode.Position = change.range.start;
		if (line === 0 || !change.text.startsWith('{') || !/^\s*\{\}?$/.test(document.lineAt(line).text))
			return;

		const above:vscode.TextLine = document.lineAt(line - 1);
		const indentation:string = above.text.slice(0, above.firstNonWhitespaceCharacterIndex);
		const current:number = document.lineAt(line).firstNonWhitespaceCharacterIndex;
		if (above.isEmptyOrWhitespace || /[([{,;}]\s*(\/\/.*)?$/.test(above.text) || current <= indentation.length)
			return;

		editor.edit((edit) => edit.replace(new api.Range(line, 0, line, current), indentation), {undoStopBefore: false, undoStopAfter: false});
	});
}
