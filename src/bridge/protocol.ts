/**
 * Has to match Bridge.PROTOCOL_VERSION in source/bridge/Bridge.hx
 */
export const PROTOCOL_VERSION:number = 16;

/**
 * Of Shadow Code, releases use it too. The default of android/app/build.gradle has to match.
 */
export const VERSION:string = '1.1.0';

export type FileType = 'file' | 'directory';

/**
 * Either a mistake or what's in it, see source/scripts/ScriptNames.hx of the app.
 */
export interface HScriptCheck
{
	error?:{ start:number; end:number; message:string };
	content?:{
		names:{ name:string; start:number; end:number; kind:'read' | 'written' }[];
		chains:{ name:string; end:number; args?:number }[][];
		variables:{ name:string; type?:string; chain?:{ name:string; end:number; args?:number }[] }[];
		imports:[short:string, path:string][];
		created:{ name:string; start:number; args:number }[];
		isClass?:boolean;
	};
}

export interface AppInfo
{
	protocol:number;
	platform:string;
	root:string;
	userData:string;
	haxeArguments:string[];
	name:string;
	/**
	 * The version of the Haxe that built the app, on phones mods are built with the same.
	 */
	haxe:string;
	/**
	 * The file with what Lua and HScript can use, it can be missing.
	 */
	scripts:string | null;
	/**
	 * Phones can start without one, `root` is an empty folder then.
	 */
	hasFolder:boolean;
	/**
	 * The folder belongs to another app on Android. Haxe can't use it, only the editor.
	 */
	isDocuments?:boolean;
}

export interface FileInfo
{
	type:FileType;
	size:number;
	mtime:number;
	readonly:boolean;
}

export interface DirectoryEntry
{
	name:string;
	type:FileType;
}

export interface FileChange
{
	path:string;
	type:'added' | 'updated' | 'deleted';
}

export interface ProgramStart
{
	id:number;
	program:string;
	args:string[];
	folder:string;
	/**
	 * NAME=value
	 */
	environment:string[];
	/**
	 * Whether `program` is a line for the shell.
	 */
	isShell:boolean;
}

export interface RunResult
{
	code:number | null;
	output:string;
	errors:string;
}

export interface BuildResult
{
	success:boolean;
	seconds:number;
	output:string;

	/**
	 * About assets that weren't copied
	 */
	messages:string[];
}

/**
 * An extension that was installed from a file
 */
export interface UnpackedExtension
{
	name:string;
	files:string[];
}

export interface WindowState
{
	customFrame:boolean;
	maximized:boolean;
}

/**
 * Everything the app can be asked for
 */
export interface Requests
{
	'app.info':{ params:void; result:AppInfo };
	'extensions.list':{ params:void; result:UnpackedExtension[] };
	'extensions.unpack':{ params:object; result:UnpackedExtension };
	'fs.stat':{ params:{ path:string }; result:FileInfo };
	'fs.readDir':{ params:{ path:string }; result:DirectoryEntry[] };
	'fs.readFile':{ params:{ path:string }; result:Uint8Array };
	'fs.writeFile':{ params:{ path:string; create:boolean; overwrite:boolean }; result:null };
	'fs.createFolder':{ params:{ path:string }; result:null };
	'fs.rename':{ params:{ path:string; newPath:string; overwrite:boolean }; result:null };
	'fs.delete':{ params:{ path:string; recursive:boolean; useTrash:boolean }; result:null };
	/**
	 * On phones, for what was chosen in their file dialog.
	 */
	'fs.allow':{ params:{ path:string }; result:null };
	/**
	 * For `documents.asked`. The content of a file is the body.
	 */
	'documents.answer':{ params:{ id:number; isFile?:boolean; result?:unknown; error?:{ code:ErrorCode; message:string } }; result:null };
	/**
	 * Null when the system has no file dialog. The path is null when nothing was chosen.
	 */
	'dialog.choose':{ params:{ save:boolean; path:string }; result:{ path:string | null } | null };
	'github.login':{ params:{ path:string; body:string }; result:{ text:string } };
	'haxe.run':{ params:{ program:string; args:string[] }; result:RunResult };
	'haxe.start':{ params:{ id:number; args:string[] }; result:null };
	'haxe.write':{ params:{ id:number }; result:null };
	'haxe.stop':{ params:{ id:number }; result:null };
	/**
	 * Without a folder it opens none.
	 */
	/**
	 * On computers, with the dialog of the system. The page has to reload when one was opened.
	 */
	'project.choose':{ params:void; result:{ opened:boolean } };
	/**
	 * With a classes.zip as the body, the page reloads after both.
	 */
	'engine.choose':{ params:Record<string, never>; result:null };
	'engine.reset':{ params:void; result:null };
	'project.close':{ params:void; result:null };
	/**
	 * Stops the ones that a page from before started.
	 */
	'program.environment':{ params:void; result:Record<string, string> };
	'program.start':{ params:ProgramStart; result:{ pid:number } };
	/**
	 * Waits until it ended, with its input as the body.
	 */
	'program.run':{ params:ProgramStart; result:RunResult };
	/**
	 * The input is over without a body.
	 */
	'program.write':{ params:{ id:number }; result:null };
	'program.stop':{ params:{ id:number }; result:null };
	/**
	 * Git uses it for GitHub. Empty without an account.
	 */
	'git.account':{ params:{ name:string; token:string }; result:null };
	'terminal.shell':{ params:void; result:{ path:string } };
	'terminal.start':{ params:{ id:number; program:string; folder:string; columns:number; rows:number }; result:{ pid:number } };
	/**
	 * With what's typed as the body.
	 */
	'terminal.write':{ params:{ id:number }; result:null };
	'terminal.resize':{ params:{ id:number; columns:number; rows:number }; result:null };
	'terminal.stop':{ params:{ id:number }; result:null };
	'project.open':{ params:{ folder:string; mod:string | null }; result:null };
	'scripts.checkLua':{ params:Record<string, never>; result:string };
	'scripts.checkHScript':{ params:Record<string, never>; result:HScriptCheck };
	'project.build':{ params:void; result:BuildResult };
	'project.restoreBackup':{ params:void; result:null };
	'window.state':{ params:void; result:WindowState };
	'window.minimize':{ params:void; result:null };
	'window.toggleMaximize':{ params:void; result:null };
	'window.close':{ params:void; result:null };
	'window.closeNow':{ params:void; result:null };
	'window.askBeforeClosing':{ params:void; result:null };
	'window.closeSeen':{ params:void; result:null };
	'window.resizeTop':{ params:void; result:null };
}

export type Method = keyof Requests;

/**
 * Everything the app can tell the editor without being asked
 */
export interface Events
{
	/**
	 * A worker wants a file that only the page can get.
	 */
	'documents.asked':{ id:number; method:string; params:object };
	'fs.changed':FileChange[];
	'fs.missedChanges':null;
	/**
	 * GitHub didn't let Git do something.
	 */
	'git.login':Record<string, never>;
	'program.output':{ id:number; stream:'stdout' | 'stderr' };
	'program.exit':{ id:number; code:number };
	'terminal.output':{ id:number };
	'terminal.exit':{ id:number; code:number };
	'haxe.output':{ id:number; stream:'stdout' | 'stderr' };
	'haxe.exit':{ id:number; code:number | null };
	'window.closeAsked':null;
	'game.trace':{ text:string };
}

export type ErrorCode =
	| 'UnknownMethod'
	| 'Internal'
	| 'NotFound'
	| 'Exists'
	| 'NotADirectory'
	| 'IsADirectory'
	| 'NoPermissions'
	| 'NoSpace'
	| 'InvalidPath'
	| 'Disconnected';

export interface ResponseMessage
{
	id:number;
	result?:unknown;
	error?:{ code:ErrorCode; message:string };
}

export interface EventMessage
{
	event:string;
	params:unknown;
}
