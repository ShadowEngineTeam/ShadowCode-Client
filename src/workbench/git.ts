import { ExtensionHostKind, registerExtension } from '@codingame/monaco-vscode-api/extensions';
import { getService, IConfigurationService, IDialogService, IStorageService, IWorkspaceTrustRequestService } from '@codingame/monaco-vscode-api';
import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import { StorageScope, StorageTarget } from '@codingame/monaco-vscode-api/vscode/vs/platform/storage/common/storage';
import { CommandsRegistry } from '@codingame/monaco-vscode-api/vscode/vs/platform/commands/common/commands';
import '@codingame/monaco-vscode-git-base-default-extension';
import { defaultSettings } from './defaults';

const TRUSTED:string = 'shadowCode.trustedRepositories';

const getAddress = (file:string):string => new URL(`${import.meta.env.BASE_URL}git/${file}`, document.baseURI).href;

/**
 * The Git extension of VS Code, made with updateGit.mjs. It uses libgit2, see source/project/Git.hx.
 */
export async function registerGit():Promise<void>
{
	const [manifest, files] = await Promise.all(['package.json', 'files.json'].map(async (name) => await (await fetch(getAddress(name))).json()));
	const {registerFileUrl} = registerExtension(manifest, ExtensionHostKind.LocalWebWorker, {system: true, path: '/git'});
	for (const file of files)
		registerFileUrl(file, getAddress(file));
}

/**
 * The settings of a repository can start programs, so the first time it's only used when the user knows where it's from. Ours doesn't start any.
 */
export async function askForTrust():Promise<void>
{
	// Git tells the AI features about commits, we don't have those
	for (const command of ['_chat.editSessions.accept', '_aiEdits.clearAiContributions'])
		CommandsRegistry.registerCommand(command, () => {});

	const [service, settings, storage, dialogs] = [await getService(IWorkspaceTrustRequestService), await getService(IConfigurationService), await getService(IStorageService), await getService(IDialogService)];
	const asked:Map<string, Promise<boolean>> = new Map();
	const ask = async (folder:string):Promise<boolean> =>
	{
		const trusted:string[] = storage.getObject(TRUSTED, StorageScope.APPLICATION, []);
		if (trusted.includes(folder))
			return true;

		const {confirmed} = await dialogs.confirm({
			message: 'Do you trust the authors of this repository?',
			detail: `${folder}\n\nGit can start programs that a repository brings with it. If you didn't make it and don't know who did, don't use Git here. You can still edit its files.`,
			primaryButton: 'Yes, Use Git',
			cancelButton: 'No'
		});
		if (confirmed)
			storage.store(TRUSTED, [...storage.getObject<string[]>(TRUSTED, StorageScope.APPLICATION, []), folder], StorageScope.APPLICATION, StorageTarget.MACHINE);

		return confirmed;
	};
	service.requestResourcesTrust = async ({uri}) =>
	{
		if (settings.getValue('git.path') === defaultSettings['git.path'])
			return true;

		const folder:string = URI.revive(uri).fsPath;
		const answer:Promise<boolean> = asked.get(folder) ?? ask(folder);
		asked.set(folder, answer);

		return await answer;
	};
}
