import type * as vscode from 'vscode';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo, BuildResult } from '../bridge/protocol';
import { toFileUri } from '../files/paths';
import { type BuildMessage, readMessages } from './buildMessages';

/**
 * Builds the project into the mod's folder and shows what went wrong in Problems.
 */
export function registerBuild(api:typeof vscode, bridge:Bridge, app:AppInfo):void
{
	const output:vscode.OutputChannel = api.window.createOutputChannel('Build');
	const problems:vscode.DiagnosticCollection = api.languages.createDiagnosticCollection('build');
	let building:boolean = false;

	async function build():Promise<void>
	{
		if (building)
			return;

		building = true;
		try
		{
			// False when a file could not be saved, the build would miss its changes
			if (!await api.workspace.saveAll())
				return;

			await api.window.withProgress({location: api.ProgressLocation.Window, title: 'Building the mod'}, async () => showResult(await bridge.request('project.build')));
		}
		catch (error)
		{
			api.window.showErrorMessage(`The mod could not be built: ${(error as Error).message}`);
		}
		finally
		{
			building = false;
		}
	}

	function showResult({success, seconds, output: text, messages}:BuildResult):void
	{
		const summary:string = success ? `Built ${app.name} in ${seconds.toFixed(1)} seconds` : 'The build failed';
		output.clear();
		output.append([text.trim(), ...messages, summary].filter((line) => line).join('\n'));
		showProblems(readMessages(text));

		if (!success)
			api.commands.executeCommand('workbench.action.problems.focus');
		else if (messages.length > 0)
			showSkippedAssets(messages.length);
		else
			api.window.setStatusBarMessage(`$(check) ${summary}`, 5000);
	}

	async function showSkippedAssets(count:number):Promise<void>
	{
		if (await api.window.showWarningMessage(`The mod was built, but ${count} of its assets could not be copied.`, 'Show Details'))
			output.show();
	}

	function showProblems(messages:BuildMessage[]):void
	{
		const byFile:Map<string, vscode.Diagnostic[]> = new Map();
		for (const {path, startLine, startColumn, endLine, endColumn, isWarning, text} of messages)
		{
			// Nobody can fix those, they're from the engine's classes
			const isOutside:boolean = /^([a-z]:|\/)/i.test(path) && !path.toLowerCase().startsWith(`${app.root.toLowerCase()}/`);
			if (isWarning && isOutside)
				continue;

			const range:vscode.Range = new api.Range(startLine, startColumn, endLine, endColumn);
			const problem:vscode.Diagnostic = new api.Diagnostic(range, text, isWarning ? api.DiagnosticSeverity.Warning : api.DiagnosticSeverity.Error);
			problem.source = 'build';
			byFile.set(path, [...byFile.get(path) ?? [], problem]);
		}

		problems.clear();
		for (const [path, found] of byFile)
			problems.set(toFileUri(/^([a-z]:|\/)/i.test(path) ? path : `${app.root}/${path}`), found);
	}

	/**
	 * The language server finds most errors too, but only in files that are open.
	 */
	function removeDuplicates(uri:vscode.Uri):void
	{
		const found:readonly vscode.Diagnostic[] = problems.get(uri) ?? [];
		const others:vscode.Diagnostic[] = api.languages.getDiagnostics(uri).filter(({source}) => source !== 'build');
		const left:vscode.Diagnostic[] = found.filter(({range, severity}) => !others.some((other) => other.severity === severity && other.range.start.isEqual(range.start)));

		if (left.length < found.length)
			problems.set(uri, left);
	}

	async function restoreBackup():Promise<void>
	{
		const question:string = 'Put back the mod\'s code from before this session?';
		const detail:string = 'Only the built file in the mod\'s folder is replaced. The project stays as it is.';
		if (await api.window.showWarningMessage(question, {modal: true, detail}, 'Restore') !== 'Restore')
			return;

		try
		{
			await bridge.request('project.restoreBackup');
			api.window.setStatusBarMessage('$(check) The backup was restored', 5000);
		}
		catch (error)
		{
			api.window.showErrorMessage((error as Error).message);
		}
	}

	// They're from the last build, so they could be in the wrong place or fixed by now
	api.workspace.onDidChangeTextDocument(({document}) => problems.delete(document.uri));
	api.languages.onDidChangeDiagnostics(({uris}) => uris.forEach(removeDuplicates));
	api.commands.registerCommand('shadowCode.build', build);
	api.commands.registerCommand('shadowCode.restoreBackup', restoreBackup);
	api.commands.registerCommand('shadowCode.showBuildOutput', () => output.show(true));
}
