import { getService, IProductService } from '@codingame/monaco-vscode-api';
import { type AppInfo, VERSION } from '../bridge/protocol';
import { createElement } from './elements';
import logo from './logo.svg';
import { openPage } from './page';

const LINKS:[icon:string, name:string, address:string][] = [
	['github', 'Shadow Code on GitHub', 'https://github.com/ShadowEngineTeam/ShadowCode'],
	['github', 'Shadow Engine on GitHub', 'https://github.com/ShadowEngineTeam/FNF-Shadow-Engine'],
	['bug', 'Report a Problem', 'https://github.com/ShadowEngineTeam/ShadowCode/issues'],
	['law', 'License', 'https://github.com/ShadowEngineTeam/ShadowCode/blob/main/LICENSE']
];

export async function showAbout(app:AppInfo):Promise<void>
{
	const editor:string = (await getService(IProductService)).version;
	const page:HTMLElement = createElement(openPage('About').page, 'div', 'phone-page-content phone-about');
	createElement<HTMLImageElement>(page, 'img', '').src = logo;
	createElement(page, 'h1', '', 'Shadow Code');
	createElement(page, 'p', '', `Version ${VERSION}`);
	createElement(page, 'p', '', 'The code editor for mods of Shadow Engine');

	const links:HTMLElement = createElement(page, 'nav', '');
	for (const [icon, name, address] of LINKS)
	{
		const link:HTMLAnchorElement = createElement(links, 'a', '');
		link.href = address;
		link.target = '_blank';
		link.rel = 'noreferrer';
		createElement(link, 'span', `codicon codicon-${icon}`);
		createElement(link, 'span', '', name);
	}

	createElement(page, 'p', 'phone-about-versions', `Made by ShadowEngineTeam with Haxe ${app.haxe} and the editor of VS Code ${editor}`);
}
