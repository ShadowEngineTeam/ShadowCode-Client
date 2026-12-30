import type * as monaco from 'monaco-editor';
import { getEditor } from './selection';

/**
 * What phone keyboards hide behind other pages, or don't have.
 */
const SYMBOLS:string[] = ['{', '}', '(', ')', ';', ':', '.', '"', "'", '=', '<', '>', '[', ']', '/', '+', '-', '*', '!', '&', '|', '$', '@', '#', '_', '?', ','];

/**
 * The row above the keyboard, instead of the toolbar.
 */
export function registerKeys(row:HTMLElement, run:(command:string)=>void):void
{
	let isSelecting:boolean = false;

	const add = (text:string, name:string, onTap:(editor:monaco.editor.ICodeEditor)=>void):HTMLButtonElement =>
	{
		const button:HTMLButtonElement = document.createElement('button');
		if (text.length > 3)
			button.innerHTML = `<span class="codicon codicon-${text}"></span>`;
		else
			button.textContent = text;
		button.ariaLabel = name;
		// The editor would lose the focus, and the keyboard would close
		button.addEventListener('mousedown', (event) => event.preventDefault());
		button.addEventListener('click', () =>
		{
			const editor:monaco.editor.ICodeEditor | null = getEditor();
			if (editor)
				onTap(editor);
		});
		row.append(button);

		return button;
	};
	const move = (direction:string) => (editor:monaco.editor.ICodeEditor):void => editor.trigger('phone', isSelecting ? `${direction}Select` : direction, null);

	add('discard', 'Undo', () => run('undo'));
	add('redo', 'Redo', () => run('redo'));
	add('Tab', 'Tab', (editor) =>
	{
		const suggestions:Element | null | undefined = editor.getDomNode()?.querySelector('.suggest-widget.visible');
		editor.trigger('phone', suggestions ? 'acceptSelectedSuggestion' : 'tab', null);
	});
	const select:HTMLButtonElement = add('Sel', 'Select with the arrows', () =>
	{
		isSelecting = !isSelecting;
		select.classList.toggle('active', isSelecting);
	});
	add('arrow-left', 'Left', move('cursorLeft'));
	add('arrow-right', 'Right', move('cursorRight'));
	add('arrow-up', 'Up', move('cursorUp'));
	add('arrow-down', 'Down', move('cursorDown'));
	for (const symbol of SYMBOLS)
		add(symbol, symbol, (editor) => editor.trigger('keyboard', 'type', {text: symbol}));
}
