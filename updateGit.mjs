// Makes public/git from the Git extension of VS Code: npm run git
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { rolldown } from 'rolldown';

// The one that monaco-vscode-api was made from
const VERSION = '1.148.0';
const TARGET = new URL('./public/git/', import.meta.url).pathname;
// The first one sends to Microsoft what is used, the other one is native
const REPLACED = {
	'@vscode/extension-telemetry': 'const nothing = () => {}; export default class { sendTelemetryEvent = nothing; sendTelemetryErrorEvent = nothing; sendRawTelemetryEvent = nothing; dispose = async () => {}; }',
	'@vscode/fs-copyfile': 'import { promises } from "fs"; export const cp = promises.cp;'
};

const folder = mkdtempSync(join(tmpdir(), 'vscode-git-'));
const run = (cwd, program, ...args) => execFileSync(program, args, {cwd, stdio: 'inherit'});
try
{
	run(folder, 'git', 'clone', '-q', '--depth', '1', '--filter=blob:none', '--sparse', '-b', VERSION, 'https://github.com/microsoft/vscode.git', '.');
	run(folder, 'git', 'sparse-checkout', 'set', 'extensions/git', 'extensions/types');
	const source = join(folder, 'extensions/git');
	run(source, 'npm', 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund');

	rmSync(TARGET, {recursive: true, force: true});
	const bundle = await rolldown({
		input: join(source, 'src/main.ts'),
		platform: 'node',
		external: ['vscode'],
		plugins: [{
			name: 'replace',
			resolveId: (name) => name in REPLACED ? `\0${name}` : null,
			load: (id) => REPLACED[id.slice(1)] ?? null
		}]
	});
	await bundle.write({file: join(TARGET, 'out/main.js'), format: 'cjs', minify: true});

	cpSync(join(source, 'resources'), join(TARGET, 'resources'), {recursive: true});
	cpSync(join(source, 'package.nls.json'), join(TARGET, 'package.nls.json'));
	cpSync(join(folder, 'LICENSE.txt'), join(TARGET, 'LICENSE.txt'));
	const {scripts, dependencies, devDependencies, allowScripts, aiKey, ...manifest} = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
	writeFileSync(join(TARGET, 'package.json'), JSON.stringify(manifest));
	const files = readdirSync(TARGET, {recursive: true, withFileTypes: true}).filter((entry) => entry.isFile()).map((entry) => relative(TARGET, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
	writeFileSync(join(TARGET, 'files.json'), JSON.stringify(files));
}
finally
{
	rmSync(folder, {recursive: true, force: true});
}
