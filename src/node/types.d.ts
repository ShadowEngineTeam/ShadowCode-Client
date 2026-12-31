declare module 'readable-stream'
{
	const stream:unknown;
	export default stream;
}

declare module 'util/'
{
	const util:Record<string, any>;
	export default util;
}

declare module 'string_decoder/'
{
	const decoder:unknown;
	export default decoder;
}

declare module 'punycode/'
{
	const punycode:unknown;
	export default punycode;
}

declare module 'events/'
{
	class EventEmitter
	{
		public static once(emitter:EventEmitter, name:string):Promise<unknown[]>;

		public on(event:string | symbol, listener:(...args:any[])=>void):this;

		public once(event:string | symbol, listener:(...args:any[])=>void):this;

		public off(event:string | symbol, listener:(...args:any[])=>void):this;

		public emit(event:string | symbol, ...args:unknown[]):boolean;

		public listenerCount(event:string | symbol):number;
	}

	export default EventEmitter;
}
