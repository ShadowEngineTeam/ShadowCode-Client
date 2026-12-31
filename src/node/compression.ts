import { Buffer } from 'buffer/';
import { decompressSync, deflateSync, gunzipSync, gzipSync, inflateSync, unzlibSync, zlibSync } from 'fflate';
import { createError, splitCallback } from './errors';
import type { StreamModule } from './streams';

type Run = (data:Uint8Array)=>Uint8Array;

const RUNS:Record<string, [method:string, run:Run]> = {
	Deflate: ['deflate', (data) => zlibSync(data)],
	DeflateRaw: ['deflateRaw', (data) => deflateSync(data)],
	Gunzip: ['gunzip', (data) => gunzipSync(data)],
	Gzip: ['gzip', (data) => gzipSync(data)],
	Inflate: ['inflate', (data) => unzlibSync(data)],
	InflateRaw: ['inflateRaw', (data) => inflateSync(data)],
	Unzip: ['unzip', (data) => decompressSync(data)]
};

const MISSING:string[] = ['BrotliCompress', 'BrotliDecompress', 'ZstdCompress', 'ZstdDecompress'];

/**
 * Node's zlib. Streams wait for all of the data, that's enough for files.
 */
export function createCompression({Transform}:StreamModule):Record<string, unknown>
{
	const zlib:Record<string, unknown> = {
		constants: {Z_NO_FLUSH: 0, Z_PARTIAL_FLUSH: 1, Z_SYNC_FLUSH: 2, Z_FULL_FLUSH: 3, Z_FINISH: 4, Z_OK: 0, Z_STREAM_END: 1, Z_BUF_ERROR: -5, Z_NO_COMPRESSION: 0, Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9, Z_DEFAULT_COMPRESSION: -1, Z_DEFAULT_STRATEGY: 0, Z_DEFAULT_WINDOWBITS: 15, BROTLI_OPERATION_FLUSH: 1, BROTLI_OPERATION_FINISH: 2, BROTLI_PARAM_QUALITY: 1}
	};
	Object.assign(zlib, zlib['constants']);

	const add = (name:string, method:string, run:Run):void =>
	{
		const now = (data:unknown):Buffer =>
		{
			try
			{
				return Buffer.from(run(typeof data === 'string' ? Buffer.from(data) : new Uint8Array(data as ArrayBuffer)));
			}
			catch (error)
			{
				throw createError('Z_DATA_ERROR', (error as Error).message);
			}
		};
		class Compressor extends (Transform as new(settings:object)=>any)
		{
			public constructor(settings?:object)
			{
				const parts:Uint8Array[] = [];
				super({
					...settings,
					transform(part:Uint8Array, _:string, done:()=>void)
					{
						parts.push(part);
						done();
					},
					flush(this:any, done:(error?:unknown)=>void)
					{
						try
						{
							this.push(now(Buffer.concat(parts as Buffer[])));
							done();
						}
						catch (error)
						{
							done(error);
						}
					}
				});
			}

			public close(done?:()=>void):void
			{
				this['destroy']();
				done?.();
			}
		}
		zlib[name] = Compressor;
		zlib[`create${name}`] = (settings?:object) => new Compressor(settings);
		zlib[`${method}Sync`] = now;
		zlib[method] = (data:unknown, ...all:any[]) =>
		{
			const [, callback] = splitCallback(all);
			queueMicrotask(() =>
			{
				let result:Buffer;
				try
				{
					result = now(data);
				}
				catch (error)
				{
					callback?.(error);

					return;
				}
				callback?.(null, result);
			});
		};
	};
	for (const [name, [method, run]] of Object.entries(RUNS))
		add(name, method, run);
	for (const name of MISSING)
	{
		add(name, name.charAt(0).toLowerCase() + name.slice(1), () =>
		{
			throw new Error(`${name} isn't available in Shadow Code`);
		});
	}

	return zlib;
}
