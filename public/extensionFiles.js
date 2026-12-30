// Runs between the editor and the files of installed extensions, see src/workbench/extensionFiles.ts
const FILES = 'https://open-vsx.org/vscode/unpkg/';

async function load(url)
{
	// The version is in the address, so a file never changes and the downloaded one also works without internet
	const response = await fetch(url, {cache: 'force-cache', credentials: 'omit'});
	if (!response.ok || !new URL(url).pathname.endsWith('.svg'))
		return response;

	// They're sent as downloads, which can't be shown
	return new Response(response.body, {headers: {'Content-Type': 'image/svg+xml', 'Access-Control-Allow-Origin': '*'}});
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) =>
{
	if (event.request.method === 'GET' && event.request.url.startsWith(FILES))
		event.respondWith(load(event.request.url));
});
