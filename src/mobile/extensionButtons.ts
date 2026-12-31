import { getService, IEditorGroupsService } from '@codingame/monaco-vscode-api';
import { FileAccess } from '@codingame/monaco-vscode-api/vscode/vs/base/common/network';
import { ThemeIcon } from '@codingame/monaco-vscode-api/vscode/vs/base/common/themables';
import { MenuId, MenuItemAction } from '@codingame/monaco-vscode-api/vscode/vs/platform/actions/common/actions';
import { IMenuService } from '@codingame/monaco-vscode-api/vscode/vs/platform/actions/common/actions.service';
import { createButton, createElement as create } from './elements';

/**
 * The buttons that extensions have above the editor on computers.
 */
export async function createExtensionButtons(menu:HTMLElement, onTap:()=>void):Promise<()=>void>
{
	const menus:IMenuService = await getService(IMenuService);
	const groups:IEditorGroupsService = await getService(IEditorGroupsService);
	const list:HTMLElement = create(menu, 'div', 'phone-menu-extensions');

	return () =>
	{
		list.replaceChildren();
		const actions = menus.getMenuActions(MenuId.EditorTitle, groups.mainPart.activeGroup.scopedContextKeyService, {shouldForwardArgs: true}).flatMap(([, found]) => found);
		for (const action of actions)
		{
			// Only the ones of extensions have a source, and ours are in the layout already
			if (!(action instanceof MenuItemAction) || !action.item.source || action.item.source.id.startsWith('shadow-engine.') || !action.enabled)
				continue;

			const {icon, category} = action.item;
			const group:string = typeof category === 'object' ? category.value : category ?? '';
			const name:string = group && !action.label.startsWith(group) ? `${group}: ${action.label}` : action.label;
			const button:HTMLButtonElement = createButton(list, ThemeIcon.isThemeIcon(icon) ? icon.id : 'extensions', name, () =>
			{
				onTap();
				action.run(groups.mainPart.activeGroup.activeEditor?.resource);
			});
			if (icon && !ThemeIcon.isThemeIcon(icon))
			{
				const image:HTMLImageElement = create(button, 'img', '');
				image.src = FileAccess.uriToBrowserUri((icon.dark ?? icon.light)!).toString(true);
				button.firstElementChild!.replaceWith(image);
			}
			create(button, 'span', '', name);
		}
	};
}
