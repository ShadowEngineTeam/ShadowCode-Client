import { getService, ICodeEditorService } from '@codingame/monaco-vscode-api';
import * as monaco from 'monaco-editor';
import { readClipboard, writeClipboard } from './app';
import { createElement } from './elements';
import { isScrolling } from './scrolling';

const TAP_DISTANCE:number = 10;
const HOLD_TIME:number = 450;
/**
 * Slow scrolling isn't holding, it starts at this distance.
 */
const HOLD_DISTANCE:number = 6;
/**
 * How long the handle of the cursor stays, it covers the text below.
 */
const CURSOR_TIME:number = 4000;

let editors:ICodeEditorService;

export function getEditor():monaco.editor.ICodeEditor | null
{
	return (editors?.getFocusedCodeEditor() ?? editors?.getActiveCodeEditor() ?? null) as monaco.editor.ICodeEditor | null;
}

/**
 * Until the keyboard is open, a second tap can come before that.
 */
const OPENING_TIME:number = 1000;

let isKeyboardAllowed:boolean = false;
let openedAt:number = -OPENING_TIME;

function allowKeyboard(isAllowed:boolean):void
{
	isKeyboardAllowed = isAllowed;
	for (const field of document.querySelectorAll<HTMLElement>('.phone-editor .inputarea'))
		field.inputMode = isAllowed ? 'text' : 'none';
}

/**
 * Android opens the keyboard when a text field with the focus changes after any touch, like for Undo or while scrolling.
 * So the one of the editor is only a real one from tapping the code until the keyboard gets closed.
 */
function blockKeyboard():void
{
	document.addEventListener('touchstart', () =>
	{
		if (!document.documentElement.classList.contains('phone-typing') && performance.now() - openedAt > OPENING_TIME)
			allowKeyboard(false);
	}, {capture: true, passive: true});
	// Each opened file can have a new one
	document.addEventListener('focusin', () => allowKeyboard(isKeyboardAllowed));
}

function openKeyboard(editor:monaco.editor.ICodeEditor | null):void
{
	openedAt = performance.now();
	allowKeyboard(true);
	editor?.focus();
	// It could have been closed while the editor still had the focus, then it doesn't open by itself
	window.shadowCodeApp?.setKeyboard(true);
}

/**
 * Tapping opens the keyboard. Holding or tapping twice selects a word too, and moving the finger after that or the handles selects more.
 */
export async function registerSelection(container:HTMLElement):Promise<void>
{
	editors = await getService(ICodeEditorService);
	blockKeyboard();

	const layout:HTMLElement = document.querySelector<HTMLElement>('.phone-layout')!;
	const bar:HTMLElement = createElement(layout, 'div', 'phone-selection');
	const handles:HTMLElement[] = ['start', 'end', 'cursor'].map((name) => createElement(layout, 'div', `phone-handle ${name}`));
	let isShown:boolean = false;
	let hasBar:boolean = false;
	let hide:ReturnType<typeof setTimeout> | undefined;
	let isMoving:boolean = false;
	let word:monaco.Range | null = null;
	let start:{ x:number; y:number } | null = null;
	let hold:ReturnType<typeof setTimeout> | undefined;

	/**
	 * Puts the handles at the ends of the selection, and the bar above it.
	 */
	function update():void
	{
		const editor:monaco.editor.ICodeEditor | null = getEditor();
		const selection:monaco.Selection | null | undefined = editor?.getSelection();
		const area:DOMRect | undefined = editor?.getDomNode()?.getBoundingClientRect();
		bar.hidden = !isShown || !hasBar || isMoving || !selection || !area;
		handles.forEach((handle, index) =>
		{
			handle.hidden = !isShown || !selection || !area || selection.isEmpty() !== (index === 2);
		});
		if (!isShown || !editor || !selection || !area)
			return;

		const ends = [selection.getStartPosition(), selection.getEndPosition(), selection.getPosition()].map((position) =>
		{
			const {left, top, height} = editor.getScrolledVisiblePosition(position)!;

			return {x: area.left + left, top: area.top + top, bottom: area.top + top + height};
		});
		ends.forEach(({x, bottom}, index) =>
		{
			const handle:HTMLElement = handles[index]!;
			handle.hidden ||= bottom <= area.top || bottom > area.bottom || x < area.left || x > area.right;
			handle.style.left = `${x}px`;
			handle.style.top = `${bottom}px`;
		});

		const above:number = ends[0]!.top - bar.offsetHeight - 8;
		const below:number = ends[1]!.bottom + 32;
		const x:number = (ends[0]!.x + ends[1]!.x) / 2 - bar.offsetWidth / 2;
		bar.style.left = `${Math.max(6, Math.min(x, innerWidth - bar.offsetWidth - 6))}px`;
		bar.style.top = `${Math.max(area.top + 4, Math.min(above > area.top ? above : below, area.bottom - bar.offsetHeight - 4))}px`;
	}

	function setMoving(moving:boolean):void
	{
		isMoving = moving;
		document.documentElement.classList.toggle('phone-selecting', moving);
		show(isShown, hasBar);
	}

	function show(visible:boolean, withBar:boolean = false):void
	{
		isShown = visible;
		hasBar = withBar;
		clearTimeout(hide);
		if (isShown && !hasBar && !isMoving)
			hide = setTimeout(() => show(false), CURSOR_TIME);
		update();
	}

	const follow = (editor:monaco.editor.ICodeEditor):void =>
	{
		editor.onDidScrollChange(update);
		editor.onDidChangeModel(() => show(false));
		editor.onDidChangeModelContent(() => show(false));
		editor.onDidChangeCursorSelection(({selection, source}) => source === 'api' || !selection.isEmpty() ? update() : show(false));
		editor.onDidLayoutChange(() =>
		{
			// The keyboard could have covered it
			const position:monaco.Position | null = editor.getPosition();
			if (position && document.documentElement.classList.contains('phone-typing'))
				editor.revealPosition(position, monaco.editor.ScrollType.Immediate);
			update();
		});
	};
	(editors.listCodeEditors() as unknown as monaco.editor.ICodeEditor[]).forEach(follow);
	editors.onCodeEditorAdd((editor) => follow(editor as unknown as monaco.editor.ICodeEditor));

	const add = (name:string, onTap:(editor:monaco.editor.ICodeEditor)=>unknown):void =>
	{
		const button:HTMLElement = createElement(bar, 'button', '', name);
		button.addEventListener('pointerdown', (event) => event.preventDefault());
		button.addEventListener('mousedown', (event) => event.preventDefault());
		button.addEventListener('click', async () =>
		{
			const editor:monaco.editor.ICodeEditor | null = getEditor();
			if (name !== 'Select All')
				show(false);
			if (editor)
				await onTap(editor);
		});
	};
	const getText = (editor:monaco.editor.ICodeEditor):string => editor.getModel()!.getValueInRange(editor.getSelection()!);
	const insert = (editor:monaco.editor.ICodeEditor, text:string):void =>
	{
		editor.pushUndoStop();
		editor.executeEdits('phone', [{range: editor.getSelection()!, text, forceMoveMarkers: true}]);
		editor.pushUndoStop();
	};
	add('Cut', async (editor) =>
	{
		await writeClipboard(getText(editor));
		insert(editor, '');
	});
	add('Copy', (editor) => writeClipboard(getText(editor)));
	add('Paste', async (editor) => insert(editor, await readClipboard()));
	add('Select All', (editor) => editor.setSelection(editor.getModel()!.getFullModelRange()));
	show(false);

	// The menu of the editor is made for a mouse. The second one is its own event for holding.
	for (const name of ['contextmenu', '-monaco-gesturecontextmenu'])
	{
		container.addEventListener(name, (event) =>
		{
			if (!(event.target as HTMLElement).closest('.monaco-editor'))
				return;

			event.preventDefault();
			event.stopPropagation();
		}, {capture: true});
	}

	function selectWord(x:number, y:number):void
	{
		const editor:monaco.editor.ICodeEditor | null = getEditor();
		const position:monaco.Position | null | undefined = editor?.getTargetAtClientPoint(x, y)?.position;
		start = null;
		if (!editor || !position)
			return;

		const found:monaco.editor.IWordAtPosition | null = editor.getModel()!.getWordAtPosition(position);
		word = new monaco.Range(position.lineNumber, found?.startColumn ?? position.column, position.lineNumber, found?.endColumn ?? position.column);
		editor.focus();
		editor.setSelection(word);
		navigator.vibrate?.(20);
		show(true, true);
	}

	container.addEventListener('touchstart', (event) =>
	{
		clearTimeout(hold);
		word = null;
		const touch:Touch = event.touches[0]!;
		start = event.touches.length === 1 && !isScrolling() && (event.target as HTMLElement).closest('.view-lines, .monaco-editor-background, .view-overlays, .margin') ? {x: touch.clientX, y: touch.clientY} : null;
		if (start)
			hold = setTimeout(() => selectWord(touch.clientX, touch.clientY), HOLD_TIME);
	}, {capture: true, passive: true});

	container.addEventListener('touchmove', (event) =>
	{
		const touch:Touch = event.touches[0]!;
		const distance:number = start ? Math.hypot(touch.clientX - start.x, touch.clientY - start.y) : 0;
		if (distance >= HOLD_DISTANCE)
			clearTimeout(hold);
		if (distance > TAP_DISTANCE)
			start = null;

		const editor:monaco.editor.ICodeEditor | null = getEditor();
		if (!word || !editor)
			return;

		event.preventDefault();
		event.stopPropagation();
		const position:monaco.Position | null | undefined = editor.getTargetAtClientPoint(touch.clientX, touch.clientY)?.position;
		// A finger always moves a bit, the word stays selected until it's outside of it
		if (!position || (!isMoving && word.containsPosition(position)))
			return;

		setMoving(true);
		editor.setSelection(word.plusRange(monaco.Range.fromPositions(position)));
	}, {capture: true, passive: false});

	container.addEventListener('touchend', (event) =>
	{
		clearTimeout(hold);
		setMoving(false);
		if (word)
		{
			// The editor would move the cursor there and lose the selection
			event.preventDefault();
			event.stopPropagation();
			openKeyboard(getEditor());

			return;
		}

		if (!start)
			return;

		show(false);
		// After the editor moved the cursor there
		setTimeout(() =>
		{
			openKeyboard(getEditor());
			// The editor itself selects the word when tapping twice
			show(true, getEditor()?.getSelection()?.isEmpty() === false);
		});
	}, {capture: true, passive: false});

	container.addEventListener('touchcancel', () =>
	{
		clearTimeout(hold);
		start = null;
		setMoving(false);
	}, {capture: true});

	handles.forEach((handle, index) =>
	{
		let fixed:monaco.Position;
		let offset:{ x:number; y:number };
		let isTap:boolean = false;

		handle.addEventListener('touchstart', (event) =>
		{
			event.preventDefault();
			isTap = true;
			const selection:monaco.Selection = getEditor()!.getSelection()!;
			fixed = index === 0 ? selection.getEndPosition() : selection.getStartPosition();
			// The text is above the finger
			const touch:Touch = event.touches[0]!;
			offset = {x: parseFloat(handle.style.left) - touch.clientX, y: parseFloat(handle.style.top) - 8 - touch.clientY};
			setMoving(true);
		}, {passive: false});

		handle.addEventListener('touchmove', (event) =>
		{
			const editor:monaco.editor.ICodeEditor = getEditor()!;
			const touch:Touch = event.touches[0]!;
			const position:monaco.Position | null | undefined = editor.getTargetAtClientPoint(touch.clientX + offset.x, touch.clientY + offset.y)?.position;
			if (!position || position.equals(index === 2 ? editor.getPosition()! : fixed))
				return;

			isTap = false;
			editor.setSelection(index === 2 ? monaco.Selection.fromPositions(position) : monaco.Selection.fromPositions(fixed, position));
			editor.revealPosition(position, monaco.editor.ScrollType.Immediate);
		}, {passive: true});

		for (const name of ['touchend', 'touchcancel'])
		{
			handle.addEventListener(name, () =>
			{
				// To paste where the cursor is
				if (index === 2 && isTap)
					hasBar = !hasBar;
				setMoving(false);
			});
		}
	});
}
