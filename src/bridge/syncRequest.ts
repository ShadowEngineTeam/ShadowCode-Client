import { BridgeError } from './bridge';
import { packFrame, unpackFrame } from './frames';
import type { Method, Requests, ResponseMessage } from './protocol';

export type SyncRequest = <M extends Method>(method:M, params:Requests[M]['params'], body?:Uint8Array)=>Requests[M]['result'];

/**
 * Waits for the answer. Only for workers, Node code expects files to be read right away.
 */
export function createSyncRequest(url:string):SyncRequest
{
	return (method, params, body) =>
	{
		const http:XMLHttpRequest = new XMLHttpRequest();
		http.open('POST', url, false);
		http.responseType = 'arraybuffer';
		const message:object = {id: 0, method, params};
		if (body)
		{
			http.setRequestHeader('Content-Type', 'application/octet-stream');
			http.send(packFrame(message, body));
		}
		else
			http.send(JSON.stringify(message));

		if (http.getResponseHeader('Content-Type') !== 'application/json')
			return unpackFrame(http.response).body as Requests[typeof method]['result'];

		const response:ResponseMessage = JSON.parse(new TextDecoder().decode(http.response));
		if (response.error)
			throw new BridgeError(response.error.code, response.error.message);

		return response.result as Requests[typeof method]['result'];
	};
}
