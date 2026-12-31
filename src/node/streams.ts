import EventEmitter from 'events/';
import stream from 'readable-stream';

export interface StreamModule
{
	Readable:new(settings?:object)=>any;
	Writable:new(settings?:object)=>any;
	Duplex:new(settings?:object)=>any;
	Transform:new(settings?:object)=>any;
	PassThrough:new(settings?:object)=>any;
	[name:string]:any;
}

const module:StreamModule = stream as unknown as StreamModule;
(module.Readable as unknown as { EventEmitter:unknown }).EventEmitter = EventEmitter;

/**
 * The ones of the browser, that Node calls web streams.
 */
export const web:object = {ReadableStream, WritableStream, TransformStream, ByteLengthQueuingStrategy, CountQueuingStrategy, TextDecoderStream, TextEncoderStream};

async function readAll(source:AsyncIterable<Uint8Array | string>):Promise<Uint8Array>
{
	const parts:Uint8Array[] = [];
	for await (const part of source)
		parts.push(typeof part === 'string' ? new TextEncoder().encode(part) : part);

	return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}

export const consumers:object = {
	arrayBuffer: async (source:AsyncIterable<Uint8Array>) => (await readAll(source)).buffer,
	buffer: readAll,
	json: async (source:AsyncIterable<Uint8Array>) => JSON.parse(new TextDecoder().decode(await readAll(source))),
	text: async (source:AsyncIterable<Uint8Array>) => new TextDecoder().decode(await readAll(source))
};

export { EventEmitter };
export default module;
