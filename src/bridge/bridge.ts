import { type Frame, packFrame, unpackFrame } from './frames';
import { openSocket, type Socket } from './pageSocket';
import type { ErrorCode, EventMessage, Events, Method, Requests, ResponseMessage } from './protocol';

export type ConnectionState = 'connecting' | 'connected' | 'closed';
export type StateListener = (state:ConnectionState)=>void;
export type EventListener = (params:unknown, body?:Uint8Array)=>void;

export class BridgeError extends Error
{
	public constructor(public readonly code:ErrorCode, message:string)
	{
		super(message);
		this.name = 'BridgeError';
	}
}

interface PendingRequest
{
	resolve(result:unknown):void;
	reject(error:BridgeError):void;
}

const FIRST_RETRY_DELAY:number = 250;
const MAX_RETRY_DELAY:number = 5000;
const CONNECT_TIMEOUT:number = 10000;

/**
 * A handler for bridging the native webview app functions with the editor.
 */
export class Bridge
{
	private socket:Socket | undefined;
	private currentState:ConnectionState = 'closed';
	private nextId:number = 1;
	private retryDelay:number = FIRST_RETRY_DELAY;
	private retryTimer:ReturnType<typeof setTimeout> | undefined;
	private readonly pending:Map<number, PendingRequest> = new Map();
	private readonly stateListeners:Set<StateListener> = new Set();
	private readonly eventListeners:Map<string, Set<EventListener>> = new Map();

	/**
	 * Answers for files that the app has no real path for, or returns null for the others.
	 */
	public answerFile:((method:string, params:object, body?:Uint8Array)=>Promise<unknown> | null) | null = null;

	public constructor(public readonly url:string) {}

	public get state():ConnectionState
	{
		return this.currentState;
	}

	public connect():void
	{
		if (this.currentState !== 'closed')
			return;

		this.open();
	}

	public dispose():void
	{
		clearTimeout(this.retryTimer);
		const socket:Socket | undefined = this.socket;
		this.socket = undefined;
		socket?.close();
		this.rejectPending();
		this.setState('closed');
	}

	/**
	 * Send a request to the native app.
	 * Parameters vary per method. Read `Requests` for more info.
	 */
	public async request<M extends Method>(
		method:M,
		...[params, body]:Requests[M]['params'] extends void ? [] : [params:Requests[M]['params'], body?:Uint8Array]
	):Promise<Requests[M]['result']>
	{
		const answer:Promise<unknown> | null = method.startsWith('fs.') ? this.answerFile?.(method, params as object, body) ?? null : null;
		if (answer)
			return await answer as Requests[M]['result'];

		const socket:Socket = await this.connected();
		const id:number = this.nextId++;
		const message:object = {id, method, params};

		return new Promise((resolve, reject) =>
		{
			this.pending.set(id, {resolve: resolve as PendingRequest['resolve'], reject});
			socket.send(body ? packFrame(message, body) : JSON.stringify(message));
		});
	}

	public onStateChange(listener:StateListener):()=>void
	{
		this.stateListeners.add(listener);

		return () => this.stateListeners.delete(listener);
	}

	public onEvent<E extends keyof Events>(event:E, listener:(params:Events[E], body?:Uint8Array)=>void):()=>void
	{
		const listeners:Set<EventListener> = this.eventListeners.get(event) ?? new Set();
		this.eventListeners.set(event, listeners.add(listener as EventListener));

		return () => listeners.delete(listener as EventListener);
	}

	private open():void
	{
		this.setState('connecting');
		const socket:Socket = openSocket(this.url);
		socket.binaryType = 'arraybuffer';
		this.socket = socket;

		socket.onopen = () =>
		{
			if (socket !== this.socket)
				return;
			this.retryDelay = FIRST_RETRY_DELAY;
			this.setState('connected');
		};

		socket.onmessage = (event) => this.receive(event.data);

		socket.onclose = () =>
		{
			if (socket !== this.socket)
				return;

			this.rejectPending();
			this.setState('connecting');
			this.retryTimer = setTimeout(() => this.open(), this.retryDelay);
			this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_DELAY);
		};
	}

	private connected():Promise<Socket>
	{
		if (this.currentState === 'connected')
			return Promise.resolve(this.socket!);

		return new Promise((resolve, reject) =>
		{
			const stop:()=>void = this.onStateChange((state) =>
			{
				if (state !== 'connected')
					return;
				clearTimeout(timeout);
				stop();
				resolve(this.socket!);
			});

			const timeout:ReturnType<typeof setTimeout> = setTimeout(() =>
			{
				stop();
				reject(new BridgeError('Disconnected', 'Could not reach the Shadow Code app.'));
			}, CONNECT_TIMEOUT);
		});
	}

	private receive(data:string | ArrayBuffer):void
	{
		let message:ResponseMessage | EventMessage;
		let body:Uint8Array | undefined;

		if (typeof data === 'string')
			message = JSON.parse(data);
		else
		{
			const frame:Frame = unpackFrame(data);
			message = frame.header as ResponseMessage | EventMessage;
			body = frame.body;
		}

		if ('event' in message)
		{
			this.eventListeners.get(message.event)?.forEach((listener) => listener(message.params, body));
			return;
		}

		const request:PendingRequest | undefined = this.pending.get(message.id);
		this.pending.delete(message.id);

		if (message.error)
			request?.reject(new BridgeError(message.error.code, message.error.message));
		else
			request?.resolve(body ?? message.result);
	}

	private rejectPending():void
	{
		const requests:PendingRequest[] = [...this.pending.values()];
		this.pending.clear();

		for (const request of requests)
			request.reject(new BridgeError('Disconnected', 'Lost the connection to the Shadow Code app.'));
	}

	private setState(state:ConnectionState):void
	{
		if (state === this.currentState)
			return;

		this.currentState = state;

		for (const listener of [...this.stateListeners])
			listener(state);
	}
}
