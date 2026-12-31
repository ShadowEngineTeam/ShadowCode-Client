const SOUND:RegExp = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac)$/i;

/**
 * Sound players of computers. Extensions ask if one is installed, and get a yes because we play the sound instead.
 */
const PLAYERS:string[] = ['afplay', 'aplay', 'cvlc', 'ffplay', 'mpg123', 'mpg321', 'mplayer', 'mpv', 'paplay', 'play', 'pw-play', 'powershell'];

export type Command =
	| { kind:'sound'; path:string }
	/**
	 * A file for Node, that can run here.
	 */
	| { kind:'program'; script:string; args:string[] }
	/**
	 * What a program would say, without having it.
	 */
	| { kind:'answer'; code:number; output:string }
	| { kind:'unknown'; program:string };

/**
 * Splits it like a terminal does.
 */
function splitWords(text:string):string[]
{
	return Array.from(text.matchAll(/(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"']+))/g), (match) => match[1]?.replace(/\\(.)/g, '$1') ?? match[2] ?? match[3]!);
}

/**
 * Most of the extensions that start a program play a sound with it, or start another file of their own.
 *
 * @param hasPrograms Whether unknown ones can be started, phones don't have any.
 */
export function readCommand(command:string, args:string[], isFile:(path:string)=>boolean, hasPrograms:boolean = false):Command
{
	const text:string = [command, ...args].join(' ');
	const [program = '', ...words]:string[] = args.length > 0 ? [command, ...args] : isFile(command) ? [command] : splitWords(command);
	const lookup:RegExpMatchArray | null = /^\s*(?:command -v|which|where(?:\.exe)?)\s+["']?([\w.-]+)/.exec(text);
	const isImitated:boolean = lookup !== null && (lookup[1] === 'node' || PLAYERS.includes(lookup[1]!));
	if (lookup && (isImitated || !hasPrograms))
	{

		return {kind: 'answer', code: isImitated ? 0 : 1, output: isImitated ? `/usr/bin/${lookup[1]}` : ''};
	}

	if (/(^|[\\/])node(\.exe)?$/.test(program))
	{
		if (/^(-v|--version)$/.test(words[0] ?? ''))
			return {kind: 'answer', code: 0, output: 'v22.0.0'};

		const index:number = words.findIndex((word) => !word.startsWith('-'));
		if (index >= 0 && [words[index]!, `${words[index]}.js`].some(isFile))
			return {kind: 'program', script: words[index]!, args: words.slice(index + 1)};
	}

	// Programs of extensions stop by themselves
	if (/(^|[\\/])(terminateProcess\.sh|taskkill(\.exe)?|p?kill)$/.test(program))
		return {kind: 'answer', code: 0, output: ''};

	// Git and others can be about a sound without playing it
	const name:string = /([^\\/]*?)(\.exe)?$/i.exec(program)![1]!.toLowerCase();
	if (hasPrograms && !PLAYERS.includes(name))
		return {kind: 'unknown', program: args.length > 0 ? command : program};

	const paths:string[] = [
		...args,
		...Array.from(text.matchAll(/"([^"]+)"|'([^']+)'/g), (match) => match[1] ?? match[2]!),
		// Quotes can be inside of other quotes
		...Array.from(text.matchAll(/'([^']+)'/g), (match) => match[1]!),
		...text.split(/\s+/)
	];
	const path:string | undefined = paths.find((candidate) => SOUND.test(candidate) && isFile(candidate));

	return path ? {kind: 'sound', path} : {kind: 'unknown', program: args.length > 0 ? command : program};
}
