import type * as vscode from 'vscode';
import { LanguageClient, RevealOutputChannelOn, State } from 'vscode-languageclient/browser';
import { toRequestUrl } from '../bridge/pageSocket';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo, DirectoryEntry, RunResult } from '../bridge/protocol';
import { isScript } from '../scripts/scriptFiles';
import { moveBracesBack } from './braceIndentation';
import { insertPackages } from './packageInserter';
import { registerQuickFixes } from './quickFixes';
import type { ServerOptions } from './server/node';

/**
 * Waits for a break in the typing.
 */
const CHECK_DELAY:number = 600;

/**
 * Completion, errors, hover, go to definition and more. All of it comes from the Haxe language server.
 */
export async function startLanguageClient(api:typeof vscode, bridge:Bridge, app:AppInfo):Promise<void>
{
	const watcher:vscode.FileSystemWatcher = api.workspace.createFileSystemWatcher('**/*.hx');
	// The client would throw away its own on every restart
	const output:vscode.LogOutputChannel = api.window.createOutputChannel('Haxe', {log: true});
	let server:Worker | null = null;
	const client:LanguageClient = new LanguageClient('haxe', 'Haxe', async () => server = startServer(bridge, app), {
		documentSelector: [
			{language: 'haxe', scheme: 'file'},
			{language: 'haxe', scheme: 'untitled'},
			{language: 'hxml', scheme: 'file'}
		],
		synchronize: {
			// The server waits for the settings before it does anything
			configurationSection: 'haxe',
			fileEvents: watcher
		},
		// They change to HScript right after they are opened
		middleware: {didOpen: (document, next) => isScript(app.root, document) ? Promise.resolve() : next(document)},
		initializationOptions: {
			displayArguments: app.haxeArguments,
			// Sockets don't exist in a worker
			displayServerConfig: {useSocket: false},
			experimentalClientCapabilities: {
				supportedCommands: ['haxe.codeAction.insertSnippet'],
				forceCommandResolveSupport: true
			}
		},
		outputChannel: output,
		revealOutputChannelOn: RevealOutputChannelOn.Never
	});

	const restart = async ():Promise<void> =>
	{
		if (client.state === State.Starting)
			return;

		output.clear();
		try
		{
			await client.stop();
		}
		catch
		{
			// Too busy to answer, the next line ends it anyway
		}
		server?.terminate();
		await client.start();
	};
	const offerRestart = async (show:typeof api.window.showWarningMessage, message:string):Promise<void> =>
	{
		let choice:string | undefined = await show(message, 'Show Error', 'Retry');
		if (choice === 'Show Error')
		{
			output.show();
			choice = await show(message, 'Retry');
		}

		if (choice === 'Retry')
			await restart();
	};

	// Same messages as the Haxe extension for VS Code
	client.onNotification('haxe/cacheBuildFailed', () =>
	{
		offerRestart(api.window.showWarningMessage, 'Unable to build cache - completion features may be slower than expected. Try fixing the error(s) and restarting the language server.');
	});
	client.onNotification('haxe/haxeKeepsCrashing', () =>
	{
		offerRestart(api.window.showErrorMessage, 'Haxe process has crashed 3 times, not attempting any more restarts.');
	});

	client.onNotification('haxe/didRunGlobalDiagnostics', () =>
	{
		api.commands.executeCommand('workbench.action.problems.focus');
	});
	client.onRequest('haxe/listLibraries', () => listLibraries(bridge));

	// The project works without one, so its arguments change when it's added or deleted
	const hxmlWatcher:vscode.FileSystemWatcher = api.workspace.createFileSystemWatcher('**/build.hxml');
	const updateArguments = async ():Promise<void> =>
	{
		const {haxeArguments}:AppInfo = await bridge.request('app.info');
		if (client.isRunning())
			await client.sendNotification('haxe/didChangeDisplayArguments', {arguments: haxeArguments});
	};
	hxmlWatcher.onDidCreate(updateArguments);
	hxmlWatcher.onDidChange(updateArguments);
	hxmlWatcher.onDidDelete(updateArguments);

	api.window.onDidChangeActiveTextEditor((editor) =>
	{
		if (editor?.document.languageId === 'haxe' && client.isRunning())
			client.sendNotification('haxe/didChangeActiveTextEditor', {uri: editor.document.uri.toString()});
	});
	checkWhileTyping(api, client);
	api.commands.registerCommand('haxe.restartLanguageServer', restart);
	api.commands.registerCommand('haxe.showOutputChannel', () => output.show(true));
	api.commands.registerCommand('haxe.runGlobalDiagnostics', () => client.sendNotification('haxe/runGlobalDiagnostics'));
	registerQuickFixes(api, client);
	insertPackages(api, client, app, watcher);
	moveBracesBack(api);

	await client.start();
}

/**
 * The server only looks for mistakes when a file is saved. Ours checks the text it has, so it doesn't have to be saved.
 */
function checkWhileTyping(api:typeof vscode, client:LanguageClient):void
{
	let timer:number | undefined;
	api.workspace.onDidChangeTextDocument(({document, contentChanges}) =>
	{
		if (document.languageId !== 'haxe' || contentChanges.length === 0)
			return;

		clearTimeout(timer);
		timer = window.setTimeout(() =>
		{
			if (client.isRunning() && !document.isClosed)
				client.sendNotification('textDocument/didSave', {textDocument: {uri: document.uri.toString()}});
		}, CHECK_DELAY);
	});
}

/**
 * Every installed library is a folder, with commas instead of the dots in its name.
 */
async function listLibraries(bridge:Bridge):Promise<{ name:string }[]>
{
	const {output}:RunResult = await bridge.request('haxe.run', {program: 'haxelib', args: ['config']});
	const entries:DirectoryEntry[] = await bridge.request('fs.readDir', {path: output.trim()});

	return entries
		.filter(({name, type}) => type === 'directory' && !name.startsWith('.'))
		.map(({name}) => ({name: name.replaceAll(',', '.')}));
}

function startServer(bridge:Bridge, app:AppInfo):Worker
{
	const worker:Worker = new Worker(new URL('./server/worker.ts', import.meta.url), {type: 'module', name: 'Haxe language server'});
	const options:ServerOptions = {
		socketUrl: bridge.url,
		requestUrl: toRequestUrl(bridge.url),
		platform: app.platform,
		root: app.root
	};
	worker.postMessage(options);

	return worker;
}
