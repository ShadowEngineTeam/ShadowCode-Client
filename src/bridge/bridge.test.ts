import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Bridge } from './bridge';
import { packFrame, unpackFrame } from './frames';

class FakeSocket
{
	static all:FakeSocket[] = [];
	static get last()
	{
		return FakeSocket.all.at(-1)!;
	}

	onopen?:()=>void;
	onclose?:()=>void;
	onmessage?:(event:{ data:unknown })=>void;
	sent:any[] = [];

	constructor(readonly url:string)
	{
		FakeSocket.all.push(this);
	}

	send(data:unknown)
	{
		this.sent.push(data);
	}

	close()
	{
		this.onclose?.();
	}

	reply(message:object)
	{
		this.onmessage?.({data: JSON.stringify(message)});
	}
}

let bridge:Bridge;

beforeEach(() =>
{
	vi.useFakeTimers();
	vi.stubGlobal('WebSocket', FakeSocket);
	FakeSocket.all = [];
	bridge = new Bridge('ws://test');
	bridge.connect();
});

afterEach(() =>
{
	bridge.dispose();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const flush:()=>Promise<unknown> = () => vi.advanceTimersByTimeAsync(0);

test('answers go to the request they belong to', async () =>
{
	FakeSocket.last.onopen!();
	const first = bridge.request('fs.readDir', {path: '/a'});
	const second = bridge.request('fs.readDir', {path: '/b'});
	await flush();

	const [a, b] = FakeSocket.last.sent.map((text) => JSON.parse(text));
	FakeSocket.last.reply({id: b.id, result: ['b']});
	FakeSocket.last.reply({id: a.id, result: ['a']});

	expect(await first).toEqual(['a']);
	expect(await second).toEqual(['b']);
});

test('errors keep their code', async () =>
{
	FakeSocket.last.onopen!();
	const request = bridge.request('fs.stat', {path: '/missing'});
	const result = expect(request).rejects.toMatchObject({code: 'NotFound', message: 'nope'});
	await flush();
	FakeSocket.last.reply({id: 1, error: {code: 'NotFound', message: 'nope'}});
	await result;
});

test('binary answers come back as bytes', async () =>
{
	FakeSocket.last.onopen!();
	const request = bridge.request('fs.readFile', {path: '/image'});
	await flush();
	FakeSocket.last.onmessage!({data: packFrame({id: 1}, new Uint8Array([0, 255, 10])).buffer});
	expect([...await request]).toEqual([0, 255, 10]);
});

test('frames survive a round trip', () =>
{
	const frame = unpackFrame(packFrame({text: 'h\u00e9llo'}, new Uint8Array([1, 2])).buffer);
	expect(frame.header).toEqual({text: 'h\u00e9llo'});
	expect([...frame.body]).toEqual([1, 2]);
});

test('requests made before connecting are sent once connected', async () =>
{
	const request = bridge.request('app.info');
	await flush();
	expect(FakeSocket.last.sent).toHaveLength(0);

	FakeSocket.last.onopen!();
	await flush();
	FakeSocket.last.reply({id: 1, result: {root: '/mod'}});
	expect(await request).toEqual({root: '/mod'});
});

test('losing the connection fails open requests and reconnects', async () =>
{
	const states:string[] = [];
	bridge.onStateChange((state) => states.push(state));
	FakeSocket.last.onopen!();
	const request = bridge.request('app.info');
	const result = expect(request).rejects.toMatchObject({code: 'Disconnected'});
	await flush();

	FakeSocket.last.close();
	await result;
	await vi.advanceTimersByTimeAsync(300);
	expect(FakeSocket.all).toHaveLength(2);
	FakeSocket.last.onopen!();
	expect(states).toEqual(['connected', 'connecting', 'connected']);
});

test('requests give up when the app never answers', async () =>
{
	const result = expect(bridge.request('app.info')).rejects.toMatchObject({code: 'Disconnected'});
	await vi.advanceTimersByTimeAsync(10000);
	await result;
});

test('disposing stops reconnecting', async () =>
{
	FakeSocket.last.onopen!();
	bridge.dispose();
	await vi.advanceTimersByTimeAsync(20000);
	expect(FakeSocket.all).toHaveLength(1);
	expect(bridge.state).toBe('closed');
});
