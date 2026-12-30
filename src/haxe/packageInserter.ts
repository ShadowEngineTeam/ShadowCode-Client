import type * as vscode from 'vscode';
import type { AppInfo } from '../bridge/protocol';
import { isScript } from '../scripts/scriptFiles';
import type { LanguageClient } from 'vscode-languageclient/browser';

/**
 * Starts new Haxe files with their package.
 */
export function insertPackages(api:typeof vscode, client:LanguageClient, app:AppInfo, watcher:vscode.FileSystemWatcher):void
{
	let created:string | null = null;

	async function insertPackage(editor:vscode.TextEditor | undefined):Promise<void>
	{
		if (!editor || editor.document.uri.toString() !== created)
			return;

		created = null;
		// Copied files already have something in them
		if (editor.document.getText() || !client.isRunning() || isScript(app.root, editor.document))
			return;

		const {pack}:{ pack:string } = await client.sendRequest('haxe/determinePackage', {fsPath: editor.document.uri.fsPath});
		if (pack && !editor.document.getText())
			await editor.edit((edit) => edit.insert(new api.Position(0, 0), `package ${pack};\n\n`));
	}

	watcher.onDidCreate((uri) =>
	{
		created = uri.toString();
		insertPackage(api.window.activeTextEditor);
	});
	api.window.onDidChangeActiveTextEditor(insertPackage);
}
