import type { IExtensionManifest } from '@codingame/monaco-vscode-api/extensions';
import haxeGrammar from './grammars/haxe.tmLanguage.json?url';
import argumentGrammar from './grammars/haxeArgument.tmLanguage.json?url';
import typeGrammar from './grammars/haxeType.tmLanguage.json?url';
import hxmlGrammar from './grammars/hxml.tmLanguage.json?url';
import hscriptIcon from './hscript.svg?url';
import settings from './settings.json';

const brackets:string[][] = [['{', '}'], ['[', ']'], ['(', ')']];
const quotes:string[][] = [['"', '"'], ["'", "'"]];
const docStart:string = '^\\s*/\\*\\*(?!/)([^*]|\\*(?!/))*$';

const haxeConfiguration:object = {
	comments: {lineComment: '//', blockComment: ['/*', '*/']},
	brackets,
	autoClosingPairs: [
		...brackets,
		{open: '"', close: '"', notIn: ['string']},
		{open: "'", close: "'", notIn: ['string', 'comment']},
		{open: '/**', close: ' */', notIn: ['string']}
	],
	autoCloseBefore: ';:.,=}])> \n\t\'',
	surroundingPairs: [...brackets, ...quotes, ['<', '>']],
	folding: {
		markers: {
			start: '^\\s*/[/*]\\s*[#{]?\\s*region\\b',
			end: '^\\s*/[/*]\\s*[#}]?\\s*end ?region\\b'
		}
	},
	indentationRules: {
		increaseIndentPattern: '^((?!//).)*(\\{[^}"\'`]*|\\([^)"\'`]*|\\[[^\\]"\'`]*)$',
		decreaseIndentPattern: '^((?!.*?/\\*).*\\*/)?\\s*[}\\]].*$',
		indentNextLinePattern: '(^\\s*(for|while|do|if|else|try|catch)|function)\\b(?!.*[;{}]\\s*(//.*|/[*].*[*]/\\s*)?$)'
	},
	onEnterRules: [
		// Between /** and */
		{beforeText: docStart, afterText: '^\\s*\\*/$', action: {indent: 'indentOutdent', appendText: ' * '}},
		{beforeText: docStart, action: {indent: 'none', appendText: ' * '}},
		// After a line that starts with *
		{beforeText: '^(\\t|[ ])*[ ]\\*([ ]([^*]|\\*(?!/))*)?$', previousLineText: '(?=^(\\s*(/\\*\\*|\\*)).*)(?=(?!(\\s*\\*/)))', action: {indent: 'none', appendText: '* '}},
		// After the closing */, which has a space too many
		{beforeText: '^(\\t|[ ])*[ ]\\*/\\s*$', action: {indent: 'none', removeText: 1}},
		{beforeText: '^\\s*(\\bcase\\s.+:|\\bdefault:)\\s*$', afterText: '^(?!\\s*(\\bcase\\b|\\bdefault\\b))', action: {indent: 'indent'}}
	]
};

const haxeCall:string = '\\b(runHaxeCode)\\s*(\\(?)\\s*';
const haxeCallCaptures:object = {1: {name: 'support.function.any-method.lua'}, 2: {name: 'punctuation.definition.parameters.begin.lua'}, 3: {name: 'string.quoted.lua'}};
const haxeCode:object = {name: 'meta.embedded.block.hscript', patterns: [{include: 'source.hscript'}]};

/**
 * Colors what runHaxeCode gets in Lua. Mistakes in it can't change the colors of the Lua after it.
 */
const luaGrammar:object = {
	scopeName: 'source.lua.hscript',
	injectionSelector: 'L:source.lua -comment -string -meta.embedded',
	patterns: [
		{match: `${haxeCall}(\\[(=*)\\[)(.*?)(\\]\\4\\])`, captures: {...haxeCallCaptures, 5: haxeCode, 6: {name: 'string.quoted.lua'}}},
		{match: `${haxeCall}(")((?:[^"\\\\]|\\\\.)*)(")`, captures: {...haxeCallCaptures, 4: haxeCode, 5: {name: 'string.quoted.lua'}}},
		{match: `${haxeCall}(')((?:[^'\\\\]|\\\\.)*)(')`, captures: {...haxeCallCaptures, 4: haxeCode, 5: {name: 'string.quoted.lua'}}},
		{
			begin: `${haxeCall}(\\[(=*)\\[)`,
			beginCaptures: haxeCallCaptures,
			while: '^(?!.*\\]\\4\\])',
			contentName: 'meta.embedded.block.hscript',
			patterns: [{include: 'source.hscript'}]
		},
		// The last line, with only the end of it
		{match: '^\\s*(\\]=*\\])(?=\\s*[),])', captures: {1: {name: 'string.quoted.lua'}}}
	]
};

const hxmlConfiguration:object = {comments: {lineComment: '#'}};

export const contributes:IExtensionManifest['contributes'] = {
	languages: [
		{id: 'haxe', extensions: ['.hx'], aliases: ['Haxe'], configuration: './haxe.configuration.json'},
		{
			id: 'hscript',
			extensions: ['.hscript', '.hxs', '.hxc'],
			aliases: ['HScript'],
			configuration: './haxe.configuration.json',
			// The one of Haxe, the icon theme has none for .hscript and .hxc
			icon: {light: './hscript.svg', dark: './hscript.svg'}
		},
		// The extension of VS Code only knows .lua
		{id: 'lua', extensions: ['.luau']},
		{id: 'hxml', extensions: ['.hxml'], aliases: ['HXML'], configuration: './hxml.configuration.json'},
		// For the code in completion and hover info
		{id: 'haxe.type'},
		{id: 'haxe.argument'}
	],
	grammars: [
		{language: 'haxe', scopeName: 'source.hx', path: './haxe.tmLanguage.json'},
		{language: 'hscript', scopeName: 'source.hscript', path: './hscript.tmLanguage.json'},
		{
			scopeName: 'source.lua.hscript',
			path: './luaHScript.tmLanguage.json',
			injectTo: ['source.lua'],
			embeddedLanguages: {'meta.embedded.block.hscript': 'hscript'}
		},
		{language: 'hxml', scopeName: 'source.hxml', path: './hxml.tmLanguage.json'},
		{language: 'haxe.type', scopeName: 'source.hx.type', path: './haxeType.tmLanguage.json'},
		{language: 'haxe.argument', scopeName: 'source.hx.argument', path: './haxeArgument.tmLanguage.json'}
	],
	// From the Haxe extension for VS Code, see vshaxe-license.md
	configuration: settings,
	commands: [
		{command: 'shadowCode.build', title: 'Build Mod', category: 'Shadow Code', icon: '$(tools)'},
		{command: 'shadowCode.restoreBackup', title: 'Restore Backup', category: 'Shadow Code'},
		{command: 'shadowCode.showBuildOutput', title: 'Show Build Output', category: 'Shadow Code'},
		{command: 'shadowCode.chooseEngine', title: 'Choose Engine (classes.zip)', category: 'Shadow Code'},
		{command: 'shadowCode.resetEngine', title: 'Use Shadow Engine Again', category: 'Shadow Code'},
		{command: 'shadowCode.addFiles', title: 'Add Files', category: 'Shadow Code'},
		{command: 'shadowCode.installVsix', title: 'Install Extension From File (.vsix)', category: 'Shadow Code'},
		{command: 'shadowCode.signIn', title: 'Sign In', category: 'GitHub'},
		{command: 'shadowCode.signOut', title: 'Sign Out', category: 'GitHub'},
		{command: 'shadowCode.toggleSync', title: 'Turn On or Off', category: 'Settings Sync'},
		{command: 'shadowCode.syncNow', title: 'Sync Now', category: 'Settings Sync'},
		{command: 'haxe.restartLanguageServer', title: 'Restart Language Server', category: 'Haxe'},
		{command: 'haxe.showOutputChannel', title: 'Show Output Channel', category: 'Haxe'},
		{command: 'haxe.runGlobalDiagnostics', title: 'Run Global Diagnostics Check', category: 'Haxe'},
		{command: 'haxe.fixAll', title: 'Fix All', category: 'Haxe'}
	],
	keybindings: [
		{command: 'shadowCode.build', key: 'ctrl+shift+b', mac: 'cmd+shift+b'},
		// The key under Escape, other keyboards than the American one don't have ` there
		{command: 'workbench.action.terminal.toggleTerminal', key: 'ctrl+[Backquote]'}
	],
	menus: {
		'editor/title': [{command: 'shadowCode.build', when: 'resourceLangId == haxe', group: 'navigation'}]
	}
};

export const files:Record<string, string> = {
	'./haxe.tmLanguage.json': new URL(haxeGrammar, location.href).href,
	// Code without a class around it
	'./hscript.tmLanguage.json': toUrl({
		scopeName: 'source.hscript',
		patterns: [{include: 'source.hx#import'}, {include: 'source.hx#using'}, {include: 'source.hx#block'}, {include: 'source.hx#block-contents'}]
	}),
	'./luaHScript.tmLanguage.json': toUrl(luaGrammar),
	'./hxml.tmLanguage.json': new URL(hxmlGrammar, location.href).href,
	'./haxeType.tmLanguage.json': new URL(typeGrammar, location.href).href,
	'./haxeArgument.tmLanguage.json': new URL(argumentGrammar, location.href).href,
	'./hscript.svg': new URL(hscriptIcon, location.href).href,
	'./haxe.configuration.json': toUrl(haxeConfiguration),
	'./hxml.configuration.json': toUrl(hxmlConfiguration)
};

function toUrl(json:object):string
{
	return URL.createObjectURL(new Blob([JSON.stringify(json)], {type: 'application/json'}));
}
