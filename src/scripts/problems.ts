import { findSimilar } from './scriptNames';
import type { Argument, Field, Place, TypeTable } from './types';
import { GAME } from './types';

export interface Problem
{
	/**
	 * Characters from the start of the file.
	 */
	start:number;
	end:number;
	message:string;
	isError:boolean;
	/**
	 * It works, but part of it does nothing.
	 */
	isHint?:boolean;
}

/**
 * Says what's wrong with a name that nothing has. It's an error when it looks like another one, the rest can come from other scripts.
 *
 * @param what Null when it's only worth telling if it looks like another one.
 */
export function createProblem(name:string, start:number, end:number, others:Iterable<string>, what:string | null):Problem | null
{
	const similar:string | null = findSimilar(name, others);
	if (!similar && name.startsWith('Function_'))
	{
		// Only the engine has these
		const real:string[] = [...others].filter((other) => other.startsWith('Function_'));

		return {start, end, message: `"${name}" doesn't exist, there is only ${real.join(', ')}`, isError: true};
	}

	return similar ? {start, end, message: `"${name}" doesn't exist, did you mean "${similar}"?`, isError: true} : what === null ? null : {start, end, message: what, isError: false};
}

/**
 * For something that isn't in an object or a class.
 */
export function findMember(name:string, start:number, place:Place, table:TypeTable):Problem
{
	const all:Map<string, Field> = table.getAll(place)!;
	const owner:string = place.type === GAME ? 'The game' : place.type.replace(/<.*/, '').split('.').pop()!;

	return createProblem(name, start, start + name.length, all.keys(), `${owner} has no "${name}"`)!;
}

/**
 * The engine fills in arguments that are missing, that's only wrong when there are none or the value to set is one of them.
 *
 * @param hasMore There can be more than those.
 */
export function describeCount(name:string, args:Argument[], count:number, hasMore:boolean = false):Pick<Problem, 'message' | 'isHint'> | null
{
	const show = (list:Argument[]):string => list.map((arg) => `"${arg.name}"`).join(', ');
	if (count > args.length && !args.some((arg) => arg.name === '...'))
		return {message: args.length === 0 ? `${name} has no arguments` : `${name} only has ${args.length} ${args.length === 1 ? 'argument' : 'arguments'}: ${show(args)}`, isHint: true};

	const missing:Argument[] = args.slice(count).filter(({isOptional}) => !isOptional);

	return missing.length > 0 && !hasMore && (count === 0 || missing.some((arg) => arg.name === 'value')) ? {message: `${name} also needs ${show(missing)}`} : null;
}

export function getWords(code:string):Set<string>
{
	return new Set(code.match(/[A-Za-z_]\w*/g));
}

/**
 * Other scripts can make a name for this one, it's written in quotes then.
 */
export function isQuoted(code:string, name:string):boolean
{
	return code.includes(`'${name}'`) || code.includes(`"${name}"`);
}
