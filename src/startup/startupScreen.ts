import { isCancellationError } from '@codingame/monaco-vscode-api/vscode/vs/base/common/errors';

declare global
{
	interface Window
	{
		showStartupError(message:string, details?:string):void;
	}
}

const STARTUP_TIMEOUT:number = 30000;

export function ignoreCancellations():void
{
	window.addEventListener('unhandledrejection', (event) =>
	{
		if (isCancellationError(event.reason))
		{
			event.preventDefault();
			event.stopImmediatePropagation();
		}
	});
}

export function watchStartup():()=>void
{
	const onError:(event:ErrorEvent)=>void = (event) => fail(event.error ?? event.message);
	const onRejection:(event:PromiseRejectionEvent)=>void = (event) => fail(event.reason);
	const timeout:ReturnType<typeof setTimeout> = setTimeout(() => fail(new Error('Starting up took too long.')), STARTUP_TIMEOUT);

	window.addEventListener('error', onError);
	window.addEventListener('unhandledrejection', onRejection);

	return () =>
	{
		clearTimeout(timeout);
		window.removeEventListener('error', onError);
		window.removeEventListener('unhandledrejection', onRejection);
	};
}

/**
 * Once the editor can be seen, the rest of it can take a bit longer.
 */
export function hideStartup():void
{
	document.getElementById('startup')!.hidden = true;
}

export function fail(error:unknown):void
{
	console.error(error);

	// Only Chromium starts the stack with the message
	const stack:string = (error instanceof Error && error.stack) || '';
	const details:string = stack.startsWith(String(error)) ? stack : `${error}\n${stack}`.trim();
	window.showStartupError('Shadow Code could not start.', details);
}
