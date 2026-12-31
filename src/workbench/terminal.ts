import { Emitter, type Event } from '@codingame/monaco-vscode-api/vscode/vs/base/common/event';
import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import { type IProcessProperty, type ITerminalChildProcess, type ITerminalLaunchError, ProcessPropertyType } from '@codingame/monaco-vscode-api/vscode/vs/platform/terminal/common/terminal';
import { type ITerminalBackend, SimpleTerminalBackend, SimpleTerminalProcess } from '@codingame/monaco-vscode-terminal-service-override';
import type { Bridge } from '../bridge/bridge';
import type { AppInfo } from '../bridge/protocol';

/**
 * What VS Code uses in a browser when nothing else was chosen, without knowing if it's there.
 */
const GUESSED:string[] = ['pwsh', 'zsh', 'bash'];

/**
 * Runs the shell of the computer, see source/window/Terminals.hx.
 */
class NativeProcess extends SimpleTerminalProcess
{
	private readonly exit:Emitter<number | undefined> = new Emitter();
	private readonly change:Emitter<IProcessProperty> = new Emitter();
	public override readonly onDidChangeProperty:Event<IProcessProperty> = this.change.event;
	public override readonly onProcessExit:Event<number | undefined> = this.exit.event;

	public constructor(private readonly bridge:Bridge, id:number, private readonly program:string, folder:string, private readonly size:{ columns:number; rows:number }, private readonly output:Emitter<string>)
	{
		super(id, id, folder, output.event);
	}

	public async start():Promise<ITerminalLaunchError | undefined>
	{
		// Letters can be cut in half between two parts
		const decoder:TextDecoder = new TextDecoder();
		const stops:(()=>void)[] = [
			this.bridge.onEvent('terminal.output', ({id}, body) =>
			{
				if (id === this.id)
					this.output.fire(decoder.decode(body, {stream: true}));
			}),
			this.bridge.onEvent('terminal.exit', ({id, code}) =>
			{
				if (id !== this.id)
					return;

				stops.forEach((stop) => stop());
				this.exit.fire(code);
			})
		];

		try
		{
			await this.bridge.request('terminal.start', {id: this.id, program: this.program, folder: this.cwd, ...this.size});
		}
		catch (error)
		{
			stops.forEach((stop) => stop());

			return {message: (error as Error).message};
		}

		this.change.fire({type: ProcessPropertyType.Title, value: /([^\\/]+?)(\.exe)?$/.exec(this.program)?.[1] ?? this.program});

		return undefined;
	}

	private last:Promise<unknown> = Promise.resolve();

	/**
	 * One after the other, the app answers several requests at once.
	 */
	public input(data:string):void
	{
		this.last = this.last.then(() => this.bridge.request('terminal.write', {id: this.id}, new TextEncoder().encode(data))).catch(() => {});
	}

	public resize(columns:number, rows:number):void
	{
		this.bridge.request('terminal.resize', {id: this.id, columns, rows});
	}

	public shutdown():void
	{
		this.bridge.request('terminal.stop', {id: this.id});
	}

	public sendSignal():void
	{
		this.shutdown();
	}

	public clearBuffer():void {}

	/**
	 * Only where it started, the shell doesn't tell where it went.
	 */
	public override refreshProperty:()=>Promise<never> = (async (type:ProcessPropertyType) => type === ProcessPropertyType.Cwd ? this.cwd : undefined) as never;
}

class NativeBackend extends SimpleTerminalBackend
{
	public constructor(private readonly bridge:Bridge, private readonly app:AppInfo)
	{
		super();
	}

	public override getDefaultSystemShell:ITerminalBackend['getDefaultSystemShell'] = async () => (await this.bridge.request('terminal.shell')).path;

	public override createProcess:ITerminalBackend['createProcess'] = async ({executable}, folder, columns, rows):Promise<ITerminalChildProcess> =>
		new NativeProcess(this.bridge, Math.floor(Math.random() * 2 ** 31), !executable || GUESSED.includes(executable) ? await this.getDefaultSystemShell() : executable, (typeof folder === 'string' ? folder : URI.revive(folder)?.fsPath) || this.app.root, {columns, rows}, new Emitter());

	public override setNextCommandId:ITerminalBackend['setNextCommandId'] = async () => {};
}

export function createTerminalBackend(bridge:Bridge, app:AppInfo):ITerminalBackend
{
	const backend:NativeBackend = new NativeBackend(bridge, app);
	backend.setReady();

	return backend;
}
