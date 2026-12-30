const START_TIME:number = 2000;
const REMOVE_TIME:number = 30000;

/**
 * Icons of extensions need it to be shown, everything else works without. WebKit doesn't have it in apps.
 */
export async function prepareExtensionFiles():Promise<void>
{
	if (!navigator.serviceWorker)
		return;

	try
	{
		const started:Promise<void> = new Promise((resolve) =>
		{
			navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {once: true});
			setTimeout(resolve, START_TIME);
		});
		const registration:ServiceWorkerRegistration = await navigator.serviceWorker.register('/extensionFiles.js');
		if (!navigator.serviceWorker.controller)
			await started;

		// It keeps working until the page closes. The port is a new one next time, so it would never be used again.
		setTimeout(() => registration.unregister(), REMOVE_TIME);
	}
	catch (error)
	{
		console.warn('Icons of extensions could be missing', error);
	}
}
