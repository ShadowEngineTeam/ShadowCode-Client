import { getService, ICommandService } from '@codingame/monaco-vscode-api';
import { EventType } from '@codingame/monaco-vscode-api/vscode/vs/base/browser/touch';
import { IContextViewService } from '@codingame/monaco-vscode-api/vscode/vs/platform/contextview/browser/contextView.service';
import './layout.css';
import { fixScrolling } from './scrolling';
import { registerSelection } from './selection';

export async function registerTouch():Promise<void>
{
	fixScrolling();
	await registerSelection(document.querySelector<HTMLElement>('.part.editor')!);
	await closeMenusOutside();
	openExplanations();
	await acceptWithEnter();
}

/**
 * Phone keyboards don't say which key Enter was, the editor ignores it then in what it asks.
 */
async function acceptWithEnter():Promise<void>
{
	const commands:ICommandService = await getService(ICommandService);
	const isInput = (target:EventTarget | null):target is HTMLInputElement => target instanceof HTMLInputElement && target.closest('.quick-input-widget') !== null;
	document.addEventListener('focusin', ({target}) =>
	{
		if (isInput(target))
			target.enterKeyHint = 'done';
	});
	document.addEventListener('keydown', (event) =>
	{
		if (event.key !== 'Enter' || event.code !== '' || !isInput(event.target))
			return;

		event.preventDefault();
		event.stopImmediatePropagation();
		commands.executeCommand('quickInput.accept');
	}, {capture: true});
}

/**
 * The arrow of a suggestion only listens to a mouse, a tap would insert the suggestion.
 */
function openExplanations():void
{
	document.addEventListener(EventType.Tap, (event) =>
	{
		const {initialTarget} = event as Event & { initialTarget?:EventTarget };
		const arrow:HTMLElement | null = initialTarget instanceof HTMLElement ? initialTarget.closest<HTMLElement>('.suggest-widget .readMore') : null;
		if (!arrow)
			return;

		event.stopImmediatePropagation();
		arrow.click();
	}, {capture: true});
}

/**
 * The menus of the editor only close with a mouse.
 */
async function closeMenusOutside():Promise<void>
{
	const views:IContextViewService = await getService(IContextViewService);
	document.addEventListener('touchstart', (event) =>
	{
		const target:EventTarget | undefined = event.composedPath()[0];
		const isInside:boolean = event.composedPath().some((element) => element instanceof HTMLElement && (element.classList.contains('context-view') || element.classList.contains('shadow-root-host')));
		if (target && !isInside)
			views.hideContextView();
	}, {capture: true, passive: true});
}
