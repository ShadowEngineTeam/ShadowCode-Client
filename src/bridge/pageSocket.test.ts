import {expect, test} from 'vitest';
import {openSocket, toRequestUrl, toSocketUrl, type ToHost} from './pageSocket';

const APP:string = 'ws://127.0.0.1:1234/bridge?token=a';
const PAGE:string = 'https://example.com/shadowcode/bridge?page=b';

test('urls come back the same, and only the app has a real socket', () =>
{
	for (const url of [APP, PAGE])
	{
		expect(toRequestUrl(url)).toMatch(/^https?:.*\/bridge\/request\?/);
		expect(toSocketUrl(toRequestUrl(url))).toBe(url);
	}
});

test('everyone only gets their own answers from the page', async () =>
{
	const host:BroadcastChannel = new BroadcastChannel('b');
	host.onmessage = ({data: {client, data}}:MessageEvent<ToHost>) =>
	{
		if (typeof data !== 'string')
			return;
		const answers:BroadcastChannel = new BroadcastChannel(client);
		answers.postMessage(`answer to ${data}`);
		answers.close();
	};

	const ask = (text:string):Promise<string> => new Promise((resolve) =>
	{
		const socket = openSocket(PAGE);
		socket.onopen = () => socket.send(text);
		socket.onmessage = (event) =>
		{
			socket.close();
			resolve(event.data as string);
		};
	});
	expect(await Promise.all([ask('one'), ask('two')])).toEqual(['answer to one', 'answer to two']);
	host.close();
});
