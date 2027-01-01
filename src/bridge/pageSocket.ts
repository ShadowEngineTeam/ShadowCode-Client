/**
 * What the page and its workers send to the program when it runs in the page, see src/web/host.ts. They all have the same channel, and each one gets its answers on its own.
 */
export interface ToHost
{
	/**
	 * The name of the channel for the answers.
	 */
	client:string;
	/**
	 * Missing when it only wants to hear about events from now on, null when it's gone.
	 */
	data?:string | ArrayBuffer | null;
}

/**
 * The parts of a WebSocket that the bridge uses, without a server.
 */
export type Socket = Pick<WebSocket, 'binaryType' | 'onopen' | 'onmessage' | 'onclose' | 'send' | 'close'>;

const PAGE:string = 'page';

/**
 * @param page The name of the channel of the page.
 */
export function createPageUrl(page:string):string
{
	return new URL(`bridge?${PAGE}=${page}`, document.baseURI).href;
}

/**
 * Where workers wait for an answer.
 */
export function toRequestUrl(url:string):string
{
	return url.replace(/^ws:/, 'http:').replace('/bridge?', '/bridge/request?');
}

export function toSocketUrl(requestUrl:string):string
{
	const url:string = requestUrl.replace('/bridge/request?', '/bridge?');

	return getPage(url) === null ? url.replace(/^http/, 'ws') : url;
}

const getPage = (url:string):string | null => new URL(url).searchParams.get(PAGE);

export function openSocket(url:string):Socket
{
	const page:string | null = getPage(url);

	return page === null ? new WebSocket(url) : createPageSocket(page);
}

function createPageSocket(page:string):Socket
{
	const client:string = crypto.randomUUID();
	const host:BroadcastChannel = new BroadcastChannel(page);
	const answers:BroadcastChannel = new BroadcastChannel(client);
	const send = (data?:ToHost['data']):void => host.postMessage({client, data} satisfies ToHost);
	const socket:Socket = {
		binaryType: 'arraybuffer',
		onopen: null,
		onmessage: null,
		onclose: null,
		send: (data) => send(data instanceof Uint8Array ? new Uint8Array(data).buffer : data as string),
		close()
		{
			send(null);
			host.close();
			answers.close();
		}
	};
	answers.onmessage = (event) => socket.onmessage?.call(socket as WebSocket, event);
	send();
	queueMicrotask(() => socket.onopen?.call(socket as WebSocket, new Event('open')));

	return socket;
}
