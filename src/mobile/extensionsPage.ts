import { getService, IExtensionService, IExtensionsWorkbenchService, ILanguageService } from '@codingame/monaco-vscode-api';
import { CancellationToken } from '@codingame/monaco-vscode-api/vscode/vs/base/common/cancellation';
import type { IDisposable } from '@codingame/monaco-vscode-api/vscode/vs/base/common/lifecycle';
import type { IPager } from '@codingame/monaco-vscode-api/vscode/vs/base/common/paging';
import { SortBy } from '@codingame/monaco-vscode-api/vscode/vs/platform/extensionManagement/common/extensionManagement';
import { ExtensionState, type IExtension } from '@codingame/monaco-vscode-api/vscode/vs/workbench/contrib/extensions/common/extensions';
import { renderMarkdownDocument } from '@codingame/monaco-vscode-api/vscode/vs/workbench/contrib/markdown/browser/markdownDocumentRenderer';
import type * as vscode from 'vscode';
import { isIncluded } from '../workbench/defaults';
import { chooseTheme, PROGRAM_REASON } from '../workbench/vsix';
import { createButton, createElement } from './elements';
import { openPage } from './page';

const SEARCH_DELAY:number = 400;

/**
 * What phones can use most, a lot of the popular ones need programs of a computer.
 */
const TABS:[name:string, query:string][] = [
	['Themes', 'category:"Themes"'],
	['Icons', 'icon theme'],
	['Popular', '']
];

/**
 * Finding, installing and removing extensions. The one of VS Code is made for a sidebar and a mouse.
 */
export async function showExtensions(api:typeof vscode):Promise<void>
{
	const store:IExtensionsWorkbenchService = await getService(IExtensionsWorkbenchService);
	const {page, header} = openPage('Extensions');
	createButton(header, 'folder-opened', 'Install From File', () => api.commands.executeCommand('shadowCode.installVsix'));

	const bar:HTMLElement = createElement(page, 'div', 'phone-search');
	createElement(bar, 'span', 'codicon codicon-search');
	const search:HTMLInputElement = createElement(bar, 'input', '');
	search.placeholder = 'Search on Open VSX';
	search.enterKeyHint = 'search';
	search.addEventListener('keydown', ({key}) => key === 'Enter' && search.blur());

	const tabs:HTMLElement = createElement(page, 'nav', 'phone-tabs');
	let tab:string = TABS[0]![1];
	for (const [name, query] of TABS)
	{
		const button:HTMLElement = createElement(tabs, 'button', query === tab ? 'active' : '', name);
		button.addEventListener('click', () =>
		{
			tab = query;
			for (const other of tabs.children)
				other.classList.toggle('active', other === button);
			startSearch();
		});
	}

	const content:HTMLElement = createElement(page, 'div', 'phone-page-content');
	const installed:HTMLElement = createElement(content, 'section', '');
	const found:HTMLElement = createElement(content, 'section', '');
	const end:HTMLElement = createElement(content, 'div', 'phone-page-end');

	let pager:IPager<IExtension> | null = null;
	let nextPage:number = 0;
	let isLoading:boolean = false;
	let shownSearch:string | null = null;
	const buttons:Map<HTMLButtonElement, IExtension> = new Map();
	const busy:Set<HTMLButtonElement> = new Set();
	const available:Map<string, Promise<boolean>> = new Map();

	function showInstalled():void
	{
		installed.replaceChildren();
		const extensions:IExtension[] = store.local.filter(({isBuiltin}) => !isBuiltin);
		if (search.value.trim() !== '' || extensions.length === 0)
			return;

		createElement(installed, 'h2', '', 'Installed');
		extensions.forEach((extension) => addRow(installed, extension));
	}

	async function startSearch():Promise<void>
	{
		const typed:string = search.value.trim();
		const text:string = typed || tab;
		// The most downloaded one with those words could be anything
		const isWords:boolean = text !== '' && !text.startsWith('category:');
		if (text === shownSearch)
			return;

		shownSearch = text;
		pager = null;
		isLoading = true;
		tabs.classList.toggle('searching', typed !== '');
		content.scrollTop = 0;
		showInstalled();
		found.replaceChildren();
		end.textContent = 'Loading...';
		try
		{
			const result:IPager<IExtension> = await store.queryGallery({text, sortBy: !isWords ? SortBy.InstallCount : SortBy.NoneOrRelevance}, CancellationToken.None);
			// Something else was typed since then
			if (text !== shownSearch)
				return;

			pager = result;
			nextPage = 1;
			createElement(found, 'h2', '', typed ? 'Results' : 'Get More');
			addFound(result.firstPage);
			isLoading = false;
			showEnd();
			loadMore();
		}
		catch (error)
		{
			if (text !== shownSearch)
				return;

			isLoading = false;
			// So it can be searched again
			shownSearch = null;
			end.textContent = navigator.onLine ? `Open VSX could not be searched: ${(error as Error).message}` : 'Finding extensions needs internet';
		}
	}

	function addFound(extensions:IExtension[]):void
	{
		for (const extension of extensions)
			if (!isIncluded(extension.identifier.id))
				addRow(found, extension);
	}

	function showEnd():void
	{
		const isDone:boolean = pager === null || nextPage * pager.pageSize >= pager.total;
		end.textContent = !isDone ? 'Loading...' : found.querySelector('.phone-extension') ? '' : 'Nothing was found';
	}

	async function loadMore():Promise<void>
	{
		const from:IPager<IExtension> | null = pager;
		if (isLoading || !from || nextPage * from.pageSize >= from.total || content.scrollTop + content.clientHeight * 2 < content.scrollHeight)
			return;

		isLoading = true;
		const extensions:IExtension[] = await from.getPage(nextPage, CancellationToken.None).catch(() => []);
		if (from !== pager)
			return;

		nextPage++;
		isLoading = false;
		addFound(extensions);
		showEnd();
		if (extensions.length > 0)
			loadMore();
	}

	function addRow(parent:HTMLElement, extension:IExtension):void
	{
		const row:HTMLElement = createElement(parent, 'div', 'phone-extension');
		addIcon(row, extension);
		const text:HTMLElement = createElement(row, 'div', 'phone-extension-text');
		createElement(text, 'strong', '', extension.displayName);
		createElement(text, 'small', '', getDetails(extension));
		createElement(text, 'p', '', extension.description);
		addAction(row, extension);
		row.addEventListener('click', () => showDetails(extension));
	}

	/**
	 * The button for installing or removing it.
	 */
	function addAction(parent:HTMLElement, extension:IExtension):void
	{
		const button:HTMLButtonElement = createElement(parent, 'button', 'phone-action');
		buttons.set(button, extension);
		button.addEventListener('click', async (event) =>
		{
			event.stopPropagation();
			const local:IExtension | undefined = findInstalled(extension);
			button.disabled = true;
			busy.add(button);
			button.textContent = local ? 'Removing' : 'Installing';
			try
			{
				if (local)
				{
					await store.uninstall(local);
				}
				else
				{
					const result:IExtension = await store.install(extension);
					if (result.local)
						await chooseTheme(api, result.local);
				}
			}
			catch (error)
			{
				if ((error as Error).name !== 'Canceled')
					api.window.showErrorMessage((error as Error).message);
			}
			busy.delete(button);
			showAll();
		});
		showState(button, extension);
	}

	/**
	 * The same one can be in the list, in its details and under the installed ones.
	 */
	function showAll():void
	{
		showInstalled();
		for (const [button, extension] of buttons)
		{
			if (!button.isConnected)
				buttons.delete(button);
			else if (!busy.has(button))
				showState(button, extension);
		}
	}

	function showState(button:HTMLButtonElement, extension:IExtension):void
	{
		const isInstalled:boolean = findInstalled(extension) !== undefined;
		button.textContent = isInstalled ? 'Remove' : 'Install';
		button.classList.toggle('installed', isInstalled);
		button.disabled = false;
		// It's above already, only a search shows all
		const row:HTMLElement | null = button.closest('.phone-extension');
		if (row?.parentElement === found)
			row.hidden = isInstalled && search.value.trim() === '';
		if (!isInstalled)
		{
			isAvailable(extension).then((available) =>
			{
				if (available || busy.has(button) || findInstalled(extension))
					return;

				button.disabled = true;
				button.textContent = 'Unavailable';
			});
		}
	}

	/**
	 * Needs a download for each one, so it's only checked once.
	 */
	function isAvailable(extension:IExtension):Promise<boolean>
	{
		const id:string = extension.identifier.id.toLowerCase();
		const known:Promise<boolean> = available.get(id) ?? store.canInstall(extension).then((result) => result === true);
		available.set(id, known);

		return known;
	}

	function findInstalled({identifier}:IExtension):IExtension | undefined
	{
		return store.local.find((local) => !local.isBuiltin && local.state !== ExtensionState.Uninstalled && local.identifier.id.toLowerCase() === identifier.id.toLowerCase());
	}

	async function showDetails(extension:IExtension):Promise<void>
	{
		const details:HTMLElement = createElement(openPage(extension.displayName).page, 'div', 'phone-page-content');
		const top:HTMLElement = createElement(details, 'div', 'phone-extension-top');
		addIcon(top, extension);
		const text:HTMLElement = createElement(top, 'div', 'phone-extension-text');
		createElement(text, 'strong', '', extension.displayName);
		createElement(text, 'small', '', getDetails(extension));
		createElement(text, 'small', '', `Version ${extension.version}`);
		createElement(details, 'p', '', extension.description);
		addAction(details, extension);
		isAvailable(extension).then((available) =>
		{
			if (!available && !findInstalled(extension))
				createElement(why, 'small', '', PROGRAM_REASON);
		});
		const why:HTMLElement = createElement(details, 'div', 'phone-extension-text');

		const readme:HTMLElement = createElement(details, 'article', '', extension.hasReadme() ? 'Loading...' : '');
		if (!extension.hasReadme())
			return;

		try
		{
			// It's sanitized by this
			readme.innerHTML = await renderMarkdownDocument(await extension.getReadme(CancellationToken.None), await getService(IExtensionService), await getService(ILanguageService)) as unknown as string;
			for (const link of readme.querySelectorAll('a'))
				link.target = '_blank';
		}
		catch
		{
			readme.textContent = 'The description could not be loaded';
		}
	}

	const listener:IDisposable = store.onChange(() =>
	{
		if (!page.isConnected)
		{
			listener.dispose();
			return;
		}

		// The button shows it until it's done
		if (busy.size === 0)
			showAll();
	});

	let delay:ReturnType<typeof setTimeout> | undefined;
	search.addEventListener('input', () =>
	{
		clearTimeout(delay);
		delay = setTimeout(startSearch, SEARCH_DELAY);
	});
	content.addEventListener('scroll', loadMore, {passive: true});
	await store.queryLocal();
	await startSearch();
}

function addIcon(parent:HTMLElement, {iconUrl}:IExtension):void
{
	const icon:HTMLElement = createElement(parent, 'div', 'phone-extension-icon');
	createElement(icon, 'span', 'codicon codicon-extensions');
	if (!iconUrl)
		return;

	const image:HTMLImageElement = document.createElement('img');
	image.loading = 'lazy';
	image.alt = '';
	image.addEventListener('load', () => icon.replaceChildren(image));
	image.src = iconUrl;
	// Lazy images only load when they're in the page
	icon.append(image);
}

function getDetails({publisherDisplayName, installCount}:IExtension):string
{
	const downloads:string = installCount ? ` • ${new Intl.NumberFormat('en', {notation: 'compact'}).format(installCount)} downloads` : '';

	return `${publisherDisplayName}${downloads}`;
}
