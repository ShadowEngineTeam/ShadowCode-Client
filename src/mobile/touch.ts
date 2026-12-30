import { getService } from '@codingame/monaco-vscode-api';
import { IContextViewService } from '@codingame/monaco-vscode-api/vscode/vs/platform/contextview/browser/contextView.service';
import './layout.css';
import { fixScrolling } from './scrolling';
import { registerSelection } from './selection';

export async function registerTouch():Promise<void>
{
	fixScrolling();
	await registerSelection(document.querySelector<HTMLElement>('.part.editor')!);
	await closeMenusOutside();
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
