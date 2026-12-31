import { getService, IContextKeyService } from '@codingame/monaco-vscode-api';
import { type IMenuItem, type ISubmenuItem, MenuId, MenuRegistry } from '@codingame/monaco-vscode-api/vscode/vs/platform/actions/common/actions';
import { isPhone } from '../mobile/app';

/**
 * They would do nothing, there's only one window and no AI for commit messages.
 */
const MISSING:Set<string> = new Set(['workbench.action.newWindow', 'workbench.action.newEmptyEditorWindow', 'scm.input.triggerSetup']);

export async function completeMenus():Promise<void>
{
	const {getMenuItems} = MenuRegistry;
	MenuRegistry.getMenuItems = (id) => getMenuItems.call(MenuRegistry, id).filter((item:IMenuItem | ISubmenuItem) => !('command' in item) || !MISSING.has(item.command.id));
	if (isPhone)
		return;

	// Websites can't open folders, but we can
	(await getService(IContextKeyService)).createKey('openFolderWorkspaceSupport', true);

	for (const [id, title, order] of [['shadowCode.signIn', 'Sign In to GitHub', 1], ['shadowCode.toggleSync', 'Turn Settings Sync On or Off', 2], ['shadowCode.syncNow', 'Sync Settings Now', 3]] as const)
		MenuRegistry.appendMenuItem(MenuId.AccountsContext, {command: {id, title}, group: '1_github', order});
}
