import { Buffer } from 'buffer/';
import { createNode, type Node, type ServerOptions } from './node';
import serverUrl from './server.js?url';

/**
 * Runs the Haxe language server in the background. It was made for Node, so it gets a small imitation of it.
 */
async function start(options:ServerOptions):Promise<void>
{
	const waiting:MessageEvent[] = [];
	self.onmessage = (event) => waiting.push(event);

	const node:Node = await createNode(options, createReader((message) => self.postMessage(message)));
	Object.assign(self, {
		global: self,
		process: node.process,
		require: node.require,
		setImmediate: (callback:(...args:unknown[])=>void, ...args:unknown[]) => setTimeout(callback, 0, ...args),
		clearImmediate: clearTimeout
	});
	await import(/* @vite-ignore */ new URL(serverUrl, self.location.href).href);

	self.onmessage = ({data}) =>
	{
		const message:Buffer = Buffer.from(JSON.stringify(data));
		node.stdin.emit('data', Buffer.concat([Buffer.from(`Content-Length: ${message.length}\r\n\r\n`), message]));
	};
	for (const event of waiting)
		self.onmessage(event);
}

/**
 * The server writes its messages with their length in front, possibly in several pieces.
 */
function createReader(onMessage:(message:unknown)=>void):(data:Uint8Array)=>void
{
	let buffer:Buffer = Buffer.alloc(0);

	return (data) =>
	{
		buffer = Buffer.concat([buffer, data]);
		while (true)
		{
			const headerEnd:number = buffer.indexOf('\r\n\r\n');
			if (headerEnd === -1)
				return;

			const length:number = Number(/Content-Length: (\d+)/i.exec(buffer.toString('utf8', 0, headerEnd))![1]);
			const start:number = headerEnd + 4;
			if (buffer.length < start + length)
				return;

			onMessage(JSON.parse(buffer.toString('utf8', start, start + length)));
			buffer = buffer.subarray(start + length) as Buffer;
		}
	};
}

self.onmessage = ({data}) => start(data);
