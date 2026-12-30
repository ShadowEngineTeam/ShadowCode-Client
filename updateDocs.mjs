// Makes src/scripts/docs.json from the documentation of Shadow Engine: npm run docs
import { writeFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const SOURCE = 'https://raw.githubusercontent.com/ShadowEngineTeam/LuaAPI/main/data.js';

const response = await fetch(SOURCE);
if (!response.ok)
	throw new Error(`${SOURCE} answered ${response.status}`);

const context = createContext({window: {}});
runInContext(await response.text(), context);
const {PAGES} = context.window;
const pages = Object.values(PAGES);
// These have old names, or none
const SKIPPED = ['introduction', 'getting-started', 'se-deprecated', 'old-mods', 'easings', 'colors', 'faq'].flatMap((page) => PAGES[page]?.sections ?? []);

const toText = (html) => html
	.replace(/<\/?code>/g, '`')
	.replace(/<br\s*\/?>|<\/p>\s*<p>/g, '\n\n')
	.replace(/<\/?(strong|b)>/g, '**')
	.replace(/<[^>]+>/g, '')
	.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
	.trim();

const functions = {};
const callbacks = {};
const variables = {};
for (const section of pages.flatMap(({sections}) => sections))
{
	if (section.kind === 'api')
	{
		const entry = {
			args: /\((.*?)\)/.exec(section.signature)?.[1] ?? '',
			text: toText(section.description),
			params: Object.fromEntries((section.params ?? []).map(([name, type, text, note]) => [name.replace(/^\?/, ''), `\`${type}\` ${toText(text ?? '')}${note ? ` (${note})` : ''}`])),
			returns: section.returns && section.returns !== 'Void' ? toText(section.returns) : undefined,
			example: section.code?.source
		};
		// Similar ones can be together
		const names = [...section.signature.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)].map(([, name]) => name);
		for (const name of new Set([section.id, ...names]))
			if (/^[a-z]\w*$/.test(name))
				functions[name] ??= entry;
	}

	if (SKIPPED.includes(section))
		continue;

	for (const [, cells] of (section.body ?? '').matchAll(/<tr>\s*(<td>.*?)<\/tr>/gs))
	{
		const row = [...cells.matchAll(/<td>(.*?)<\/td>/gs)].map(([, cell]) => cell);
		const type = row.length > 2 && row[1] !== '—' ? toText(row[1]) : undefined;
		const text = toText(row.at(-1));
		// Like `getWindowX()`, `getWindowY()`
		for (const [, name, isCall, args = ''] of row[0].replace(/<[^>]+>/g, '').matchAll(/([A-Za-z_]\w*)(\(([^)]*)\))?(?=\s*(?:[,/]|$))/g))
		{
			if (isCall && /^(on[A-Z]|new$|.*[nN]ote(Hit|Miss)|preUpdate|event)/.test(name))
				callbacks[name] ??= {args, types: type, text};
			else if (isCall)
				functions[name] ??= {args, text, params: {}, returns: type};
			else
				variables[name] ??= {type, text};
		}
	}
}

writeFileSync(new URL('src/scripts/docs.json', import.meta.url), `${JSON.stringify({functions, callbacks, variables}, null, '\t')}\n`);
console.log(`${Object.keys(functions).length} functions, ${Object.keys(callbacks).length} callbacks and ${Object.keys(variables).length} variables`);
