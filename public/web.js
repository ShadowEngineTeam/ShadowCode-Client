// Between the web version and its files, see src/web/web.ts
importScripts('./extensionFiles.js');

const TYPES = {css: 'text/css', html: 'text/html', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml'};
const BINARY = 'application/octet-stream';

function isolate(response)
{
	if (response.status === 0)
		return response;

	const headers = new Headers(response.headers);
	headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
	headers.set('Cross-Origin-Opener-Policy', 'same-origin');
	headers.set('Cross-Origin-Resource-Policy', 'cross-origin');

	return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}

// The program runs in the page, src/web/host.ts answers there
function ask(page, data)
{
	const client = crypto.randomUUID();
	const answers = new BroadcastChannel(client);
	const host = new BroadcastChannel(page);

	return new Promise((resolve) =>
	{
		answers.onmessage = (event) =>
		{
			answers.close();
			resolve(event.data);
		};
		host.postMessage({client, data});
		host.close();
	});
}

const respond = (data) => isolate(new Response(data, {headers: {'Content-Type': typeof data === 'string' ? 'application/json' : BINARY}}));

async function request(url, request)
{
	const isBinary = request.headers.get('Content-Type') === BINARY;

	return respond(await ask(url.searchParams.get('page'), isBinary ? await request.arrayBuffer() : await request.text()));
}

async function readFile(url)
{
	const path = url.searchParams.get('path');
	const data = await ask(url.searchParams.get('page'), JSON.stringify({id: 0, method: 'fs.readFile', params: {path}}));
	if (typeof data === 'string')
		return isolate(new Response(null, {status: 404}));

	// Four bytes with the length of a header come first
	return isolate(new Response(data.slice(4 + new DataView(data).getUint32(0, true)), {headers: {'Content-Type': TYPES[path.split('.').pop().toLowerCase()] ?? BINARY}}));
}

self.addEventListener('fetch', (event) =>
{
	const url = new URL(event.request.url);
	if (url.origin !== location.origin)
	{
		// Pictures of the store, which can't be shown here when they're asked for normally
		if (event.request.mode === 'no-cors' && url.hostname === 'open-vsx.org')
			event.respondWith(fetch(url));

		return;
	}

	const path = url.href.startsWith(registration.scope) ? url.pathname.slice(new URL(registration.scope).pathname.length) : '';
	event.respondWith(path === 'bridge/request' ? request(url, event.request) : path === 'bridge/file' ? readFile(url) : fetch(event.request).then(isolate));
});
