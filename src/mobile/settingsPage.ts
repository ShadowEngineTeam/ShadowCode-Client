import { getService, IConfigurationService } from '@codingame/monaco-vscode-api';
import type { IDisposable } from '@codingame/monaco-vscode-api/vscode/vs/base/common/lifecycle';
import { ConfigurationTarget } from '@codingame/monaco-vscode-api/vscode/vs/platform/configuration/common/configuration';
import { ConfigurationScope, Extensions, type IConfigurationNode, type IConfigurationRegistry, type IRegisteredConfigurationPropertySchema } from '@codingame/monaco-vscode-api/vscode/vs/platform/configuration/common/configurationRegistry';
import { Registry } from '@codingame/monaco-vscode-api/vscode/vs/platform/registry/common/platform';
import type * as vscode from 'vscode';
import { getAccount, onAccountChange } from '../github/account';
import { getSync } from '../github/sync';
import { createButton, createElement as create } from './elements';
import { openPage } from './page';

type Property = IRegisteredConfigurationPropertySchema;

const MAX_FOUND:number = 60;
const SEARCH_DELAY:number = 200;

/**
 * What people change on phones, with shorter names.
 */
const COMMON:[key:string, name:string][] = [
	['editor.fontSize', 'Text Size'],
	['editor.wordWrap', 'Word Wrap'],
	['files.autoSave', 'Auto Save'],
	['editor.tabSize', 'Tab Size'],
	['editor.insertSpaces', 'Spaces Instead of Tabs'],
	['editor.lineNumbers', 'Line Numbers'],
	['editor.quickSuggestions.other', 'Suggestions While Typing'],
	['editor.autoClosingBrackets', 'Close Brackets'],
	['editor.fontFamily', 'Font'],
	['editor.fontLigatures', 'Font Ligatures'],
	['editor.renderWhitespace', 'Show Spaces'],
	['editor.formatOnSave', 'Format When Saving']
];

/**
 * Parts of VS Code that phones don't have.
 */
const HIDDEN:RegExp = /^(accessibility|audioCues|breadcrumbs|chat|debug|diffEditor|editor\.(accessibility|editContext|minimap)|github\.copilot|inlineChat|mcp|merge-conflict|multiDiffEditor|notebook|remote|scm|security|task|telemetry|terminal|testing|window|workbench\.(activity|browser|layoutControl|panel|secondarySideBar|sideBar|statusBar|editor\.useModal)|zenMode)/;

/**
 * The page shows its own changes already.
 */
let isSaving:boolean = false;

const registry:IConfigurationRegistry = Registry.as(Extensions.Configuration);

/**
 * The settings of VS Code don't fit on a phone, they are made for a wide window and a mouse.
 */
export async function showSettings(api:typeof vscode):Promise<void>
{
	const configuration:IConfigurationService = await getService(IConfigurationService);
	const {page, header} = openPage('Settings');
	createButton(header, 'json', 'Edit as JSON', () =>
	{
		page.remove();
		api.commands.executeCommand('workbench.action.openSettingsJson');
	});

	const bar:HTMLElement = create(page, 'div', 'phone-search');
	create(bar, 'span', 'codicon codicon-search');
	const search:HTMLInputElement = create(bar, 'input', '');
	search.placeholder = 'Search in all settings';
	search.enterKeyHint = 'search';
	search.addEventListener('keydown', ({key}) => key === 'Enter' && search.blur());

	const content:HTMLElement = create(page, 'div', 'phone-page-content');
	const properties:Record<string, Property> = registry.getConfigurationProperties();
	const addSettings = (parent:HTMLElement, entries:[string, string][]):void =>
	{
		const list:HTMLElement = create(parent, 'section', 'phone-settings');
		for (const [key, name] of entries)
			addSetting(list, configuration, api, key, name, properties[key]);
	};

	function showAll():void
	{
		content.replaceChildren();
		showAccount(create(content, 'div', ''), api);
		create(content, 'h2', '', 'Look');
		const look:HTMLElement = create(content, 'section', 'phone-settings');
		addLink(look, 'symbol-color', 'Theme', String(configuration.getValue('workbench.colorTheme')), () => api.commands.executeCommand('workbench.action.selectTheme'));
		addLink(look, 'file', 'File Icons', '', () => api.commands.executeCommand('workbench.action.selectIconTheme'));
		create(content, 'h2', '', 'Editor');
		addSettings(content, COMMON);

		const groups:Map<string, string[]> = getGroups(properties);
		for (const [title, isExtension] of [['Extensions', true], ['More', false]] as const)
		{
			const found:[string, string[]][] = [...groups].filter(([name]) => name.startsWith('\0') === isExtension);
			if (found.length === 0)
				continue;

			create(content, 'h2', '', title);
			const list:HTMLElement = create(content, 'section', 'phone-settings');
			for (const [name, keys] of found)
			{
				const shown:string = name.replace('\0', '');
				addLink(list, isExtension ? 'extensions' : 'settings', shown, `${keys.length}`, () => addSettings(create(openPage(shown).page, 'div', 'phone-page-content'), keys.map((key) => [key, getName(key)])));
			}
		}
	}

	function showFound(words:string[]):void
	{
		content.replaceChildren();
		const found:[string, string][] = Object.keys(properties)
			.filter((key) => isShown(key, properties[key]!))
			.map((key):[string, string, string] => [key, getName(key), `${key} ${getName(key)}`.toLowerCase()])
			.map(([key, name, text]):[string, string, number] => [key, name, words.every((word) => text.includes(word)) ? 2 : words.every((word) => `${text} ${getDescription(properties[key]!)}`.toLowerCase().includes(word)) ? 1 : 0])
			.filter(([, , score]) => score > 0)
			.sort((a, b) => b[2] - a[2])
			.slice(0, MAX_FOUND)
			.map(([key, name]) => [key, name]);
		if (found.length === 0)
			create(content, 'div', 'phone-page-end', 'Nothing was found');
		else
			addSettings(content, found);
	}

	const update = (keepsPlace:boolean = false):void =>
	{
		const place:number = keepsPlace ? content.scrollTop : 0;
		const words:string[] = search.value.toLowerCase().split(/\s+/).filter(Boolean);
		if (words.length === 0)
			showAll();
		else
			showFound(words);
		content.scrollTop = place;
	};
	// From a sync, or the list of themes
	const listener:IDisposable = configuration.onDidChangeConfiguration(() =>
	{
		if (!page.isConnected)
			listener.dispose();
		else if (!isSaving && !content.contains(document.activeElement))
			update(true);
	});
	let delay:ReturnType<typeof setTimeout> | undefined;
	search.addEventListener('input', () =>
	{
		clearTimeout(delay);
		delay = setTimeout(() => update(), SEARCH_DELAY);
	});
	update();
}

function showAccount(parent:HTMLElement, api:typeof vscode):void
{
	const update = ():void =>
	{
		parent.replaceChildren();
		create(parent, 'h2', '', 'GitHub');
		const list:HTMLElement = create(parent, 'section', 'phone-settings');
		const account = getAccount();
		const run = async (command:string):Promise<void> =>
		{
			await api.commands.executeCommand(command);
			update();
		};
		if (!account)
		{
			addLink(list, 'github', 'Sign In', 'For Settings Sync and extensions', () => run('shadowCode.signIn'));

			return;
		}

		addLink(list, 'github', account.name, 'Tap to sign out', async () =>
		{
			if (await api.window.showInformationMessage(`Sign out of ${account.name}?`, {modal: true}, 'Sign Out'))
				await run('shadowCode.signOut');
		});
		const {isOn, time} = getSync();
		addSwitch(create(list, 'label', 'phone-setting'), 'Settings Sync', 'The same settings and extensions on all of your devices', isOn, () => run('shadowCode.toggleSync'));
		if (isOn)
			addLink(list, 'sync', 'Sync Now', time ? `Last: ${new Date(time).toLocaleString([], {dateStyle: 'short', timeStyle: 'short'})}` : '', () => run('shadowCode.syncNow'));
	};
	const stop:()=>void = onAccountChange(() =>
	{
		if (parent.isConnected)
			update();
		else
			stop();
	});
	update();
}

function getGroups(properties:Record<string, Property>):Map<string, string[]>
{
	const groups:Map<string, string[]> = new Map();
	const add = (node:IConfigurationNode, title:string):void =>
	{
		const name:string = node.extensionInfo ? `\0${node.extensionInfo.displayName ?? node.extensionInfo.id}` : title;
		const keys:string[] = Object.keys(node.properties ?? {}).filter((key) => properties[key] && isShown(key, properties[key]!));
		if (keys.length > 0)
			groups.set(name, [...new Set([...groups.get(name) ?? [], ...keys])].sort());
		node.allOf?.forEach((child) => add(child, name));
	};
	for (const node of registry.getConfigurations())
		add(node, node.title ?? 'Other');

	return new Map([...groups].sort(([a], [b]) => a.localeCompare(b)));
}

function isShown(key:string, {deprecationMessage, markdownDeprecationMessage, included, scope}:Property):boolean
{
	return !HIDDEN.test(key) && !key.startsWith('[') && included !== false && scope !== ConfigurationScope.APPLICATION && !deprecationMessage && !markdownDeprecationMessage;
}

/**
 * editor.fontSize is called Font Size.
 */
function getName(key:string):string
{
	const words:string = key.split('.').slice(1).join(': ') || key;

	return words.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/(^|: )\w/g, (start) => start.toUpperCase());
}

function getDescription({description, markdownDescription}:Property):string
{
	return (description ?? markdownDescription ?? '').replace(/`#([^#`]+)#`/g, (_, key:string) => getName(key)).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').split('\n')[0]!;
}

function addSetting(list:HTMLElement, configuration:IConfigurationService, api:typeof vscode, key:string, name:string, property?:Property):void
{
	const [, parentKey, part]:string[] = /^(editor\.quickSuggestions)\.(\w+)$/.exec(key) ?? [];
	const value:unknown = configuration.getValue(key);
	const save = async (changed:unknown):Promise<void> =>
	{
		isSaving = true;
		try
		{
			if (parentKey)
				await configuration.updateValue(parentKey, {...configuration.getValue<object>(parentKey), [part!]: changed}, ConfigurationTarget.USER);
			else
				await configuration.updateValue(key, changed, ConfigurationTarget.USER);
		}
		catch (error)
		{
			api.window.showErrorMessage(`${name} could not be changed: ${(error as Error).message}`);
		}
		isSaving = false;
	};
	const row:HTMLElement = create(list, 'label', 'phone-setting');
	const description:string = property ? getDescription(property) : '';
	const types:unknown[] = property ? [property.type].flat() : [];
	const choices:unknown[] | undefined = parentKey ? ['on', 'inline', 'off'] : property?.enum;
	if (!parentKey && (types.includes('boolean') && !choices))
	{
		addSwitch(row, name, description, value === true, save);

		return;
	}

	const text:HTMLElement = create(row, 'span', 'phone-setting-text', name);
	if (description)
		create(text, 'small', '', description);
	if (choices)
	{
		const select:HTMLSelectElement = create(row, 'select', '');
		choices.forEach((choice, index) =>
		{
			const option:HTMLOptionElement = create(select, 'option', '', property?.enumItemLabels?.[index] ?? String(choice));
			option.selected = choice === value;
		});
		select.addEventListener('change', () => save(choices[select.selectedIndex]));
	}
	else if (types.some((type) => ['string', 'number', 'integer'].includes(type as string)))
	{
		const isNumber:boolean = !types.includes('string');
		const input:HTMLInputElement = create(row, 'input', isNumber ? 'number' : '');
		input.type = 'text';
		input.inputMode = isNumber ? 'decimal' : 'text';
		input.autocapitalize = 'off';
		input.value = String(value ?? '');
		input.addEventListener('keydown', ({key}) => key === 'Enter' && input.blur());
		input.addEventListener('change', () =>
		{
			const number:number = Number(input.value.replace(',', '.'));
			const {minimum = -Infinity, maximum = Infinity} = property!;
			if (isNumber && (input.value.trim() === '' || Number.isNaN(number)))
			{
				input.value = String(configuration.getValue(key));

				return;
			}

			const changed:unknown = isNumber ? Math.min(Math.max(number, minimum), maximum) : input.value;
			input.value = String(changed);
			save(changed);
		});
	}
	else
	{
		create(row, 'span', 'codicon codicon-json');
		row.addEventListener('click', () =>
		{
			document.querySelectorAll('.phone-page').forEach((page) => page.remove());
			api.commands.executeCommand('workbench.action.openSettingsJson', {revealSetting: {key, edit: true}});
		});
	}
}

function addSwitch(row:HTMLElement, name:string, description:string, isOn:boolean, onChange:(isOn:boolean)=>void):void
{
	const text:HTMLElement = create(row, 'span', 'phone-setting-text', name);
	if (description)
		create(text, 'small', '', description);
	const box:HTMLInputElement = create(row, 'input', 'phone-switch');
	box.type = 'checkbox';
	box.role = 'switch';
	box.checked = isOn;
	box.addEventListener('change', () => onChange(box.checked));
}

function addLink(list:HTMLElement, icon:string, name:string, details:string, onTap:()=>void):void
{
	const row:HTMLButtonElement = createButton(list, icon, name, onTap);
	row.classList.add('phone-setting');
	const text:HTMLElement = create(row, 'span', 'phone-setting-text', name);
	if (details)
		create(text, 'small', '', details);
	create(row, 'span', 'codicon codicon-chevron-right');
}
