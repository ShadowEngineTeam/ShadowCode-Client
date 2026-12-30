type Listener = (...args:any[])=>void;

/**
 * Node's EventEmitter.
 */
export class EventEmitter
{
	private listenersOf:Map<string, { listener:Listener; isOnce:boolean }[]> = new Map();

	public on(event:string, listener:Listener):this
	{
		return this.add(event, listener, false);
	}

	public once(event:string, listener:Listener):this
	{
		return this.add(event, listener, true);
	}

	public addListener(event:string, listener:Listener):this
	{
		return this.on(event, listener);
	}

	public off(event:string, listener:Listener):this
	{
		this.listenersOf.set(event, (this.listenersOf.get(event) ?? []).filter((entry) => entry.listener !== listener));

		return this;
	}

	public removeListener(event:string, listener:Listener):this
	{
		return this.off(event, listener);
	}

	public removeAllListeners(event?:string):this
	{
		if (event === undefined)
			this.listenersOf.clear();
		else
			this.listenersOf.delete(event);

		return this;
	}

	public emit(event:string, ...args:unknown[]):boolean
	{
		const listeners = this.listenersOf.get(event) ?? [];
		this.listenersOf.set(event, listeners.filter(({isOnce}) => !isOnce));
		listeners.forEach(({listener}) => listener.apply(this, args));

		return listeners.length > 0;
	}

	public listenerCount(event:string):number
	{
		return this.listenersOf.get(event)?.length ?? 0;
	}

	public setMaxListeners():this
	{
		return this;
	}

	private add(event:string, listener:Listener, isOnce:boolean):this
	{
		this.listenersOf.set(event, [...this.listenersOf.get(event) ?? [], {listener, isOnce}]);

		return this;
	}
}
