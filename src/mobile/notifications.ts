import { getService, INotificationService } from '@codingame/monaco-vscode-api';
import { Severity } from '@codingame/monaco-vscode-api/vscode/vs/platform/notification/common/notification';
import { type INotificationChangeEvent, type INotificationsModel, type INotificationViewItem, NotificationChangeType } from '@codingame/monaco-vscode-api/vscode/vs/workbench/common/notifications';
import { NotificationPriority } from '@codingame/monaco-vscode-api/vscode/vs/platform/notification/common/notification';
import { createButton, createElement as create } from './elements';

const MAX_SHOWN:number = 3;
const SHOW_TIME:number = 12000;

/**
 * The ones of VS Code are cut off, and need a mouse to open and close them.
 */
export async function showNotifications(layout:HTMLElement):Promise<void>
{
	const {model} = await getService(INotificationService) as unknown as { model:INotificationsModel };
	const list:HTMLElement = create(layout, 'div', 'phone-notifications');
	const cards:Map<INotificationViewItem, HTMLElement> = new Map();

	function add(item:INotificationViewItem):void
	{
		if (item.priority === NotificationPriority.SILENT)
			return;

		const card:HTMLElement = create(list, 'div', 'phone-notification');
		card.role = 'alert';
		cards.set(item, card);
		fill(card, item);
		item.onDidChangeContent(() => fill(card, item));
		// Questions stay until they are answered
		if (!item.sticky && !item.hasProgress)
			setTimeout(() => remove(item), SHOW_TIME);
		const [oldest]:INotificationViewItem[] = [...cards.keys()];
		if (cards.size > MAX_SHOWN)
			remove(oldest!);
	}

	function remove(item:INotificationViewItem):void
	{
		cards.get(item)?.remove();
		cards.delete(item);
	}

	model.onDidChangeNotification(({kind, item}:INotificationChangeEvent) =>
	{
		if (kind === NotificationChangeType.ADD)
			add(item);
		else if (kind === NotificationChangeType.REMOVE)
			remove(item);
	});
	[...model.notifications].reverse().forEach(add);
}

function fill(card:HTMLElement, item:INotificationViewItem):void
{
	const icon:string = item.hasProgress ? 'loading codicon-modifier-spin' : item.severity === Severity.Error ? 'error' : item.severity === Severity.Warning ? 'warning' : 'info';
	card.replaceChildren();
	create(card, 'span', `codicon codicon-${icon}`);
	const text:HTMLElement = create(card, 'div', 'phone-notification-text');
	for (const node of item.message.linkedText.nodes)
	{
		if (typeof node === 'string')
			text.append(node);
		else
			create<HTMLAnchorElement>(text, 'a', '', node.label).href = node.href;
	}
	createButton(card, 'close', 'Close', () => item.close());

	const actions = item.actions?.primary ?? [];
	if (actions.length === 0)
		return;

	const buttons:HTMLElement = create(card, 'div', 'phone-notification-buttons');
	for (const action of actions)
	{
		const button:HTMLButtonElement = create(buttons, 'button', 'phone-action', action.label);
		button.addEventListener('click', () =>
		{
			action.run();
			item.close();
		});
	}
}
