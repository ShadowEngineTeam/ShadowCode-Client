import type * as vscode from 'vscode';
import type { LanguageClient, Location, Position, Range } from 'vscode-languageclient/browser';

/**
 * Commands the language server's quick fixes run in the editor.
 */
export function registerQuickFixes(api:typeof vscode, client:LanguageClient):void
{
	api.commands.registerCommand('haxe.codeAction.highlightInsertion', async (uri:string, range:Range) =>
	{
		const editor:vscode.TextEditor = await api.window.showTextDocument(api.Uri.parse(uri));
		editor.revealRange(client.protocol2CodeConverter.asRange(range));
	});
	api.commands.registerCommand('haxe.codeAction.insertSnippet', async (uri:string, range:Range, snippet:string) =>
	{
		const editor:vscode.TextEditor = await api.window.showTextDocument(api.Uri.parse(uri));
		// The server already indented it
		await editor.insertSnippet(new api.SnippetString(snippet), client.protocol2CodeConverter.asRange(range), {
			undoStopBefore: true,
			undoStopAfter: true,
			keepWhitespace: true
		});
	});
	// For the reference counts above fields, a setting
	api.commands.registerCommand('haxe.showReferences', (uri:string, position:Position, locations:Location[]) =>
	{
		const {asPosition, asLocation} = client.protocol2CodeConverter;

		return api.commands.executeCommand('editor.action.showReferences', api.Uri.parse(uri), asPosition(position), locations.map(asLocation));
	});
	api.commands.registerCommand('haxe.fixAll', () => fixAll(api));
}

/**
 * Applies every fix that doesn't need a choice.
 */
async function fixAll(api:typeof vscode):Promise<void>
{
	const document:vscode.TextDocument | undefined = api.window.activeTextEditor?.document;
	// The errors are from the last save, so they could be in the wrong place by now
	if (!document || document.isDirty)
		return;

	const everything:vscode.Range = new api.Range(0, 0, document.lineCount, 0);
	const actions:vscode.CodeAction[] = await api.commands.executeCommand('vscode.executeCodeActionProvider', document.uri, everything, api.CodeActionKind.QuickFix.value);
	const fixes:vscode.WorkspaceEdit = new api.WorkspaceEdit();
	for (const {kind, edit} of actions)
	{
		if (!edit || !kind?.value.endsWith('auto'))
			continue;

		for (const [uri, edits] of edit.entries())
			fixes.set(uri, [...fixes.get(uri), ...edits]);
	}

	await api.workspace.applyEdit(fixes);
	await document.save();
}
