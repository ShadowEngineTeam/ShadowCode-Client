import { SOUND } from './support';

/**
 * Sound players of computers. Extensions ask if one is installed, and get a yes because we play the sound instead.
 */
const PLAYERS:string[] = ['afplay', 'aplay', 'cvlc', 'ffplay', 'mpg123', 'mpg321', 'mplayer', 'mpv', 'paplay', 'play', 'pw-play', 'powershell'];

export type Command =
	| { kind:'sound'; path:string }
	/**
	 * Asks if there is a program.
	 */
	| { kind:'lookup'; exists:boolean }
	| { kind:'unknown'; program:string };

/**
 * There are no other programs to start, but most of the extensions that start one only play a sound with it.
 */
export function readCommand(command:string, args:string[], isFile:(path:string)=>boolean):Command
{
	const text:string = [command, ...args].join(' ');
	const lookup:RegExpMatchArray | null = /^\s*(?:command -v|which|where(?:\.exe)?)\s+["']?([\w.-]+)/.exec(text);
	if (lookup)
		return {kind: 'lookup', exists: PLAYERS.includes(lookup[1]!)};

	const paths:string[] = [
		...args,
		...Array.from(text.matchAll(/"([^"]+)"|'([^']+)'/g), (match) => match[1] ?? match[2]!),
		// Quotes can be inside of other quotes
		...Array.from(text.matchAll(/'([^']+)'/g), (match) => match[1]!),
		...text.split(/\s+/)
	];
	const path:string | undefined = paths.find((candidate) => SOUND.test(candidate) && isFile(candidate));

	return path ? {kind: 'sound', path} : {kind: 'unknown', program: command.trim().split(/\s+/)[0] ?? ''};
}
