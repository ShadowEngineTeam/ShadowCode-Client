export interface Frame
{
	header:unknown;
	body:Uint8Array;
}

/**
 * A binary message: 4 byte little endian length, JSON of that length, then raw data.
 */
export function packFrame(header:object, body:Uint8Array):Uint8Array<ArrayBuffer>
{
	const json:Uint8Array = new TextEncoder().encode(JSON.stringify(header));
	const frame:Uint8Array<ArrayBuffer> = new Uint8Array(4 + json.length + body.length);

	new DataView(frame.buffer).setUint32(0, json.length, true);
	frame.set(json, 4);
	frame.set(body, 4 + json.length);

	return frame;
}

export function unpackFrame(data:ArrayBuffer):Frame
{
	const length:number = new DataView(data).getUint32(0, true);

	return {
		header: JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length))),
		body: new Uint8Array(data, 4 + length)
	};
}
