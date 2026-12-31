import { Buffer } from 'buffer/';
import { createError } from './errors';
import type { StreamModule } from './streams';

const STATUS_CODES:Record<number, string> = {
	200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
	400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 422: 'Unprocessable Entity', 429: 'Too Many Requests',
	500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout'
};

/**
 * Node's http and https, with what browsers can do: no servers, and only sites that allow it.
 */
export function createWeb(scheme:'http' | 'https', {Readable, Writable}:StreamModule, notice:(text:string)=>void):Record<string, unknown>
{
	class IncomingMessage extends (Readable as new(settings:object)=>any)
	{
		public readonly httpVersion:string = '1.1';
		public readonly headers:Record<string, string | string[]> = {};
		public readonly rawHeaders:string[] = [];
		public readonly statusCode:number;
		public readonly statusMessage:string;
		public readonly url:string;
		public readonly complete:boolean = true;
		public readonly socket:object = {};

		public constructor(response:Response)
		{
			const reader:ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader();
			super({
				read(this:any)
				{
					if (!reader)
					{
						this.push(null);

						return;
					}
					reader.read().then(({done, value}) => this.push(done ? null : Buffer.from(value)), (error) => this.destroy(error));
				}
			});
			this.statusCode = response.status;
			this.statusMessage = response.statusText || (STATUS_CODES[response.status] ?? '');
			this.url = response.url;
			response.headers.forEach((value, name) =>
			{
				this.headers[name] = value;
				this.rawHeaders.push(name, value);
			});
			// It's unpacked already
			delete this.headers['content-encoding'];
			delete this.headers['content-length'];
		}

		public setTimeout():this
		{
			return this;
		}
	}

	class ClientRequest extends (Writable as new(settings:object)=>any)
	{
		public readonly method:string;
		public readonly path:string;
		public readonly host:string;
		public aborted:boolean = false;
		private readonly headers:Map<string, string> = new Map();
		private readonly controller:AbortController = new AbortController();

		public constructor(address:URL, settings:Record<string, any>, onResponse?:(response:IncomingMessage)=>void)
		{
			const parts:Uint8Array[] = [];
			super({
				write(part:string | Uint8Array, encoding:string, done:()=>void)
				{
					parts.push(typeof part === 'string' ? Buffer.from(part, encoding as 'utf8') : part);
					done();
				},
				final(this:ClientRequest, done:()=>void)
				{
					done();
					this.start(address, parts.length > 0 ? Buffer.concat(parts as Buffer[]) : undefined);
				}
			});
			this.method = String(settings['method'] ?? 'GET').toUpperCase();
			this.path = address.pathname + address.search;
			this.host = address.host;
			for (const [name, value] of Object.entries(settings['headers'] ?? {}))
				this.setHeader(name, value);
			if (settings['auth'])
				this.setHeader('Authorization', `Basic ${btoa(settings['auth'])}`);
			if (onResponse)
				this['once']('response', onResponse);
			settings['signal']?.addEventListener('abort', () => this.abort());
			if (settings['timeout'])
				this.setTimeout(settings['timeout']);
		}

		public setHeader(name:string, value:unknown):this
		{
			this.headers.set(name.toLowerCase(), String(value));

			return this;
		}

		public getHeader(name:string):string | undefined
		{
			return this.headers.get(name.toLowerCase());
		}

		public getHeaders():object
		{
			return Object.fromEntries(this.headers);
		}

		public hasHeader(name:string):boolean
		{
			return this.headers.has(name.toLowerCase());
		}

		public removeHeader(name:string):void
		{
			this.headers.delete(name.toLowerCase());
		}

		public flushHeaders():void {}

		public setNoDelay():void {}

		public setSocketKeepAlive():void {}

		public setTimeout(time:number, onTimeout?:()=>void):this
		{
			if (onTimeout)
				this['once']('timeout', onTimeout);
			setTimeout(() => !this['isDone'] && this['emit']('timeout'), time);

			return this;
		}

		public abort():void
		{
			this.aborted = true;
			this.controller.abort();
			this['destroy']();
		}

		private async start(address:URL, body?:Uint8Array):Promise<void>
		{
			try
			{
				const response:Response = await fetch(address, {
					method: this.method,
					headers: [...this.headers].filter(([name]) => !/^(host|connection|content-length|accept-encoding|user-agent|cookie|origin|referer|te|upgrade)$/.test(name)),
					body: /^(GET|HEAD)$/.test(this.method) ? undefined : body as BodyInit | undefined,
					signal: this.controller.signal
				});
				this['isDone'] = true;
				this['emit']('response', new IncomingMessage(response));
				this['emit']('close');
			}
			catch (error)
			{
				this['isDone'] = true;
				if (this.aborted)
					return;

				notice(`It could not reach ${address.host}. Extensions can only use sites that allow it here.`);
				this['emit']('error', createError('ECONNREFUSED', `${address.host}: ${(error as Error).message}`));
			}
		}
	}

	function request(...all:any[]):ClientRequest
	{
		const onResponse:((response:IncomingMessage)=>void) | undefined = typeof all.at(-1) === 'function' ? all.pop() : undefined;
		const [first, second]:any[] = all;
		const isAddress:boolean = typeof first === 'string' || first instanceof URL;
		const settings:Record<string, any> = (isAddress ? second : first) ?? {};
		const address:URL = isAddress ? new URL(first) : new URL(`${settings['protocol'] ?? `${scheme}:`}//${settings['hostname'] ?? settings['host'] ?? 'localhost'}${settings['port'] ? `:${settings['port']}` : ''}${settings['path'] ?? '/'}`);

		return new ClientRequest(address, settings, onResponse);
	}

	class Agent
	{
		public options:object = {};
		public maxSockets:number = Infinity;

		public destroy():void {}
	}

	return {
		Agent,
		ClientRequest,
		IncomingMessage,
		METHODS: ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT'],
		OutgoingMessage: ClientRequest,
		STATUS_CODES,
		ServerResponse: class ServerResponse extends (Writable as new()=>any) {},
		get: (...all:any[]) =>
		{
			const started:ClientRequest = request(...all);
			started['end']();

			return started;
		},
		globalAgent: new Agent(),
		maxHeaderSize: 16384,
		request,
		validateHeaderName: () => {},
		validateHeaderValue: () => {}
	};
}
