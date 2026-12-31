import { md5, ripemd160, sha1 } from '@noble/hashes/legacy.js';
import { hmac } from '@noble/hashes/hmac.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { Buffer } from 'buffer/';
import { createError, splitCallback } from './errors';
import type { StreamModule } from './streams';

const HASHES = {md5, sha1, sha224, sha256, sha384, sha512, ripemd160, rmd160: ripemd160};

type Name = keyof typeof HASHES;

function find(name:string):(typeof HASHES)[Name]
{
	const known:string = name.toLowerCase().replace('-', '').replace(/^rsa/, '');
	if (!Object.hasOwn(HASHES, known))
		throw createError('ERR_CRYPTO_INVALID_DIGEST', `Invalid digest: ${name}`);

	return HASHES[known as Name];
}

const toBytes = (data:unknown, encoding?:string):Uint8Array => typeof data === 'string' ? Buffer.from(data, (encoding ?? 'utf8') as 'utf8') : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data as ArrayBuffer);
const toOutput = (bytes:Uint8Array, encoding?:string):unknown => encoding && encoding !== 'buffer' ? Buffer.from(bytes).toString(encoding as 'hex') : Buffer.from(bytes);

/**
 * The parts of Node's crypto that don't need keys.
 */
export function createCrypto({Transform}:StreamModule):Record<string, unknown>
{
	type State = { update(data:Uint8Array):unknown; digest():Uint8Array; clone():State };

	class Hash extends (Transform as new(settings:object)=>any)
	{
		public constructor(private readonly state:State)
		{
			super({
				transform(this:Hash, part:unknown, encoding:string, done:()=>void)
				{
					this.update(part, encoding === 'buffer' ? undefined : encoding);
					done();
				},
				flush(this:Hash, done:()=>void)
				{
					this['push'](this.digest());
					done();
				}
			});
		}

		public update(data:unknown, encoding?:string):this
		{
			this.state.update(toBytes(data, encoding));

			return this;
		}

		public digest(encoding?:string):unknown
		{
			return toOutput(this.state.digest(), encoding);
		}

		public copy():Hash
		{
			return new Hash(this.state.clone());
		}
	}

	const random = (size:number):Buffer =>
	{
		const bytes:Uint8Array<ArrayBuffer> = new Uint8Array(size);
		// Browsers only give so much at once
		for (let i:number = 0; i < size; i += 65536)
			crypto.getRandomValues(bytes.subarray(i, i + 65536));

		return Buffer.from(bytes);
	};
	const later = (run:(...args:any[])=>unknown) => (...all:any[]):unknown =>
	{
		const [args, callback] = splitCallback(all);
		if (!callback)
			return run(...args);

		queueMicrotask(() =>
		{
			let result:unknown;
			try
			{
				result = run(...args);
			}
			catch (error)
			{
				callback(error);

				return;
			}
			callback(null, result);
		});

		return undefined;
	};
	const pbkdf2Sync = (password:unknown, salt:unknown, iterations:number, length:number, digest:string):Buffer => Buffer.from(pbkdf2(find(digest) as typeof sha256, toBytes(password), toBytes(salt), {c: iterations, dkLen: length}));
	const scryptSync = (password:unknown, salt:unknown, length:number, {N = 16384, r = 8, p = 1}:{ N?:number; r?:number; p?:number } = {}):Buffer => Buffer.from(scrypt(toBytes(password), toBytes(salt), {N, r, p, dkLen: length}));
	const fill = (target:Uint8Array, offset:number = 0, size:number = target.length - offset):Uint8Array =>
	{
		target.set(random(size), offset);

		return target;
	};

	return {
		Hash,
		constants: {},
		createHash: (name:string) => new Hash(find(name).create() as unknown as State),
		createHmac: (name:string, key:unknown) => new Hash(hmac.create(find(name) as typeof sha256, toBytes(key)) as unknown as State),
		getCiphers: () => [],
		getCurves: () => [],
		getHashes: () => Object.keys(HASHES),
		getRandomValues: (target:Uint8Array<ArrayBuffer>) => crypto.getRandomValues(target),
		hash: (name:string, data:unknown, encoding:string = 'hex') => toOutput(find(name)(toBytes(data)), encoding),
		pbkdf2: later(pbkdf2Sync),
		pbkdf2Sync,
		pseudoRandomBytes: later(random),
		randomBytes: later(random),
		randomFill: later(fill),
		randomFillSync: fill,
		randomInt: later((from:number, to?:number) => to === undefined ? Math.floor(Math.random() * from) : from + Math.floor(Math.random() * (to - from))),
		randomUUID: () => crypto.randomUUID(),
		scrypt: later(scryptSync),
		scryptSync,
		subtle: crypto.subtle,
		timingSafeEqual: (a:Uint8Array, b:Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index]),
		webcrypto: crypto
	};
}
