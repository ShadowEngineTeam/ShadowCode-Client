/**
 * An error or warning from Haxe. Lines and columns start from 0.
 */
export interface BuildMessage
{
	path:string;
	startLine:number;
	startColumn:number;
	endLine:number;
	endColumn:number;
	isWarning:boolean;
	text:string;
}

/**
 * Like `source/Main.hx:10: characters 9-12 : Unknown identifier : abc`, or with `lines 10-12` when it's longer than one.
 */
const MESSAGE:RegExp = /^(.+?\.\w+):(\d+): (?:characters (\d+)(?:-(\d+))?|lines (\d+)-(\d+)) : (Warning : )?(.*)$/;

const WHOLE_LINE:number = 10000;

export function readMessages(output:string):BuildMessage[]
{
	const messages:BuildMessage[] = [];
	for (const line of output.split(/\r?\n/))
	{
		const match:RegExpExecArray | null = MESSAGE.exec(line);
		if (!match)
			continue;

		const [, path = '', lineNumber, start, end, firstLine, lastLine, warning, text = ''] = match;
		const last:BuildMessage | undefined = messages.at(-1);
		// More details about the message before it
		if (last && text.startsWith('... '))
		{
			last.text += `\n${text.slice(4)}`;
			continue;
		}

		messages.push({
			path,
			startLine: Number(firstLine ?? lineNumber) - 1,
			startColumn: start ? Number(start) - 1 : 0,
			endLine: Number(lastLine ?? lineNumber) - 1,
			endColumn: start ? Number(end ?? start) - 1 : WHOLE_LINE,
			isWarning: warning !== undefined,
			text
		});
	}

	return messages;
}
