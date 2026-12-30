import { createButton, createElement } from './elements';

/**
 * Covers everything until the back button is used. They can be on top of each other.
 */
export function openPage(title:string):{ page:HTMLElement; header:HTMLElement }
{
	const page:HTMLElement = createElement(document.querySelector<HTMLElement>('.phone-layout')!, 'div', 'phone-page');
	const header:HTMLElement = createElement(page, 'header', 'phone-header');
	createButton(header, 'arrow-left', 'Back', closePage);
	createElement(createElement(header, 'div', 'phone-title'), 'div', 'phone-file', title);

	return {page, header};
}

/**
 * @return Whether one was open.
 */
export function closePage():boolean
{
	const page:Element | undefined = [...document.querySelectorAll('.phone-page')].pop();
	page?.remove();

	return page !== undefined;
}
