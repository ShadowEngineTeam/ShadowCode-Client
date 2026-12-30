import { expectWorker } from '../node/extensions';
import extensionHostUrl from '../node/extensionHost.worker?worker&url';

const workers:Record<string, ()=>Worker> = {
	editorWorkerService: () => new Worker(new URL('@codingame/monaco-vscode-api/workers/editor.worker', import.meta.url), {type: 'module'}),
	TextMateWorker: () => new Worker(new URL('@codingame/monaco-vscode-textmate-service-override/worker', import.meta.url), {type: 'module'}),
	LocalFileSearchWorker: () => new Worker(new URL('@codingame/monaco-vscode-search-service-override/worker', import.meta.url), {type: 'module'}),
	OutputLinkDetectionWorker: () => new Worker(new URL('@codingame/monaco-vscode-output-service-override/worker', import.meta.url), {type: 'module'})
};

/**
 * VS Code asks for these by name when it needs one.
 */
export function registerWorkers():void
{
	self.MonacoEnvironment = {
		getWorker(_, label)
		{
			const create:(()=>Worker) | undefined = workers[label];
			if (!create)
				throw new Error(`There is no worker called ${label}`);

			return create();
		},
		// The one for extensions is started from its own frame, so that needs the address
		getWorkerUrl(_, label)
		{
			if (label !== 'extensionHostWorkerMain')
				return undefined;

			expectWorker();

			return new URL(extensionHostUrl, location.href).href;
		},
		getWorkerOptions: () => ({type: 'module'})
	};
}
