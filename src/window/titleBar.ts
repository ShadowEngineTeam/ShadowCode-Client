import './titleBar.css';

/**
 * Moves the window buttons from index.html into the title bar, so it makes room for them.
 */
export function moveWindowControls():void
{
	const controls:HTMLElement = document.getElementById('window-controls')!;
	document.querySelector('.part.titlebar .titlebar-right')!.append(controls);
}
