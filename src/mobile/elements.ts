export function createElement<T extends HTMLElement = HTMLElement>(parent:HTMLElement, tag:string, className:string, text:string = ''):T
{
	const element:T = document.createElement(tag) as T;
	element.className = className;
	element.textContent = text;
	parent.append(element);

	return element;
}

export function createButton(parent:HTMLElement, icon:string, name:string, onTap:()=>void):HTMLButtonElement
{
	const button:HTMLButtonElement = createElement(parent, 'button', 'phone-button');
	button.ariaLabel = name;
	createElement(button, 'span', `codicon codicon-${icon}`);
	// The editor would lose the focus, and the keyboard would close
	button.addEventListener('pointerdown', (event) => event.preventDefault());
	button.addEventListener('mousedown', (event) => event.preventDefault());
	button.addEventListener('click', onTap);
	button.addEventListener('pointerdown', () => button.classList.add('pressed'));
	for (const end of ['pointerup', 'pointercancel', 'pointerleave'])
		button.addEventListener(end, () => button.classList.remove('pressed'));

	return button;
}
