import type { HScriptCheck } from '../bridge/protocol';
import { createProblem, describeCount, findMember, getWords, isQuoted, type Problem } from './problems';
import type { ScriptNames } from './scriptNames';
import { GAME, type Place, readArguments, type TypeTable } from './types';

type Content = NonNullable<HScriptCheck['content']>;
type Chain = Content['chains'][number];

/**
 * What HScript has without the engine giving it.
 */
const HSCRIPT_NAMES:string[] = ['this', 'super', 'null', 'true', 'false', 'trace', 'Array', 'Bool', 'Class', 'Dynamic', 'Enum', 'Float', 'IMap', 'Int', 'IntIterator', 'Map', 'String'];

/**
 * @param lua The file it's in, and what the rest of it has.
 */
export function findHScriptProblems(code:string, {error, content}:HScriptCheck, {hscript, table}:ScriptNames, lua?:{ shared:string[]; file:string }):Problem[]
{
	if (error)
		return [{...error, isError: true}];
	if (!table || !content)
		return [];

	const file:string = lua?.file ?? code;
	// The state's own things work without `game`
	const all:Set<string> = new Set([...HSCRIPT_NAMES, ...hscript.map(({name}) => name), ...table.getAll({type: GAME, isClass: false})!.keys(), ...lua?.shared ?? []]);
	const missing:Content['names'] = content.names.filter(({name}) => !isQuoted(file, name) && !all.has(name));
	const words:Set<string> = getWords(code);
	missing.forEach(({name}) => words.delete(name));
	const candidates:Set<string> = new Set([...words, ...all]);

	return [
		...missing.map(({name, start, kind}) =>
		{
			const from:number = findName(code, name, start);

			return createProblem(name, from, from + name.length, candidates, kind === 'read' ? `"${name}" doesn't exist` : null);
		}).filter((problem) => problem !== null),
		...new ChainChecker(code, file, content, table, new Set(lua?.shared)).find()
	];
}

/**
 * The position can be of a whole text with the name in it.
 */
function findName(code:string, name:string, start:number):number
{
	return code.startsWith(name, start) ? start : Math.max(0, code.search(new RegExp(`\\b${name}\\b`)));
}

/**
 * Follows things like `game.boyfriend.scale.x`.
 */
class ChainChecker
{
	private readonly variables:Map<string, Content['variables'][number] | null> = new Map();
	private readonly imports:Map<string, string>;
	private readonly busy:Set<string> = new Set();

	public constructor(private readonly code:string, private readonly file:string, private readonly content:Content, private readonly table:TypeTable, private readonly shared:Set<string>)
	{
		this.imports = new Map(content.imports);
		for (const variable of content.variables)
		{
			const known = this.variables.get(variable.name);
			// Two with the same name can be different things
			this.variables.set(variable.name, known === undefined || JSON.stringify(known) === JSON.stringify(variable) ? variable : null);
		}
	}

	public find():Problem[]
	{
		return [
			...this.content.chains.map((chain) => this.check(chain)),
			...this.content.created.map((created) => this.checkCreated(created))
		].filter((problem) => problem !== null);
	}

	private check(chain:Chain):Problem | null
	{
		const place:Place | null = this.findStart(chain[0]!);
		if (!place)
			return null;

		const steps:Chain = chain.slice(1);
		const {missing} = this.table.follow(place, steps, this.imports);
		if (!missing)
			return null;

		const {name, end, args} = steps[missing.index]!;
		// The end can be after its arguments
		const start:number = this.code.lastIndexOf(name, (missing.index === 0 ? chain[0]! : steps[missing.index - 1]!).end + name.length + 1);
		const from:number = start >= 0 && start < end ? start : findName(this.code, name, end - name.length);
		if (!missing.field)
			return isQuoted(this.file, name) ? null : findMember(name, from, missing.place, this.table);

		const wrong = describeCount(name, readArguments(missing.field.args!), args!);

		return wrong && {start: from, end: from + name.length, isError: false, ...wrong};
	}

	private checkCreated({name, start}:Content['created'][number]):Problem | null
	{
		if (this.variables.has(name) || this.imports.has(name) || this.shared.has(name) || /^(Array|Map|String|\w*Map)$/.test(name) || this.table.findClass(name) !== null || isQuoted(this.file, name))
			return null;

		const from:number = this.code.indexOf(name, start);

		return from < 0 ? null : createProblem(name, from, from + name.length, this.table.classNames, `There is no class "${name}"`);
	}

	private findStart({name, args}:Chain[number]):Place | null
	{
		const game:Place = {type: GAME, isClass: false};
		const variable = this.variables.get(name);
		if (variable !== undefined)
			return args !== undefined ? null : name === 'game' && !variable?.type && variable?.chain === undefined ? null : this.getVariable(name);
		if (this.shared.has(name))
			return null;
		if (name === 'game')
			return game;

		// A class can be meant by its name, a variable of the state has a small letter
		if (/^[A-Z]/.test(name))
		{
			const found:string | null | undefined = this.table.findClass(name, this.imports);

			return found && args === undefined ? {type: found, isClass: true} : null;
		}

		// The names of a class are its own, not the ones of the state
		if (this.content.isClass)
			return null;

		return this.table.getAll(game)!.has(name) ? this.table.follow(game, [args === undefined ? {name} : {name, args}], this.imports).place : null;
	}

	private getVariable(name:string):Place | null
	{
		const variable = this.variables.get(name);
		if (!variable || this.busy.has(name))
			return null;
		if (variable.type)
			return this.table.toPlace(variable.type, this.imports);
		if (!variable.chain)
			return null;

		// It can lead back to itself
		this.busy.add(name);
		const [first, ...rest]:Chain = variable.chain;
		const start:Place | null = this.findStart(first!);
		this.busy.delete(name);

		// A class in a variable is still a class
		return start && (rest.length > 0 ? this.table.follow(start, rest, this.imports).place : start);
	}
}
