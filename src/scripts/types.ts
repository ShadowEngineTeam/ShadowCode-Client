import type { ScriptName } from './scriptNames';

/**
 * Name, type and arguments. Without a type it can be anything, without arguments it's a variable.
 */
export type FieldRow = [name:string, type?:string | null, args?:string];

export interface TypeInfo
{
	parent?:string;
	fields:FieldRow[];
	statics?:FieldRow[];
}

/**
 * What the engine has, see shadowcode/ScriptTypes.hx there.
 */
export interface EngineTypes
{
	/**
	 * What HScript knows without an import.
	 */
	classes:Record<string, string>;
	/**
	 * `game` can be any of them.
	 */
	states:string[];
	types:Record<string, TypeInfo>;
	/**
	 * Other names of them, like typedefs.
	 */
	aliases:Record<string, string>;
	/**
	 * All of the classes there are.
	 */
	names:string[];
}

export interface Field
{
	name:string;
	type?:string;
	args?:string;
}

/**
 * An object of a class, or the class itself.
 */
export interface Place
{
	type:string;
	isClass:boolean;
}

export interface Step
{
	name:string;
	args?:number;
}

/**
 * Something that isn't there, or null when nothing is known about it.
 */
export interface Missing
{
	index:number;
	place:Place;
	/**
	 * Has it, but it's used in a wrong way.
	 */
	field?:Field;
}

export interface Argument
{
	name:string;
	type?:string;
	isOptional:boolean;
}

export const GAME:string = 'game';

/**
 * Objects of these are nearly always something that extends them.
 */
const TOO_GENERAL:Set<string> = new Set([
	'backend.MusicBeatState', 'backend.MusicBeatSubstate', 'flixel.FlxBasic', 'flixel.FlxState', 'flixel.FlxSubState', 'flixel.graphics.tile.FlxGraphicsShader', 'openfl.display.DisplayObject', 'openfl.display.Shader'
]);

/**
 * Has their items in `members`.
 */
const GROUPS:RegExp = /^(?:flixel\.group\.\w+\.)?(FlxTypedGroup|FlxTypedContainer|FlxTypedSpriteGroup|FlxTypedSpriteContainer)<(.+)>$/;

export class TypeTable
{
	private readonly fields:Map<string, Map<string, Field>> = new Map();
	private readonly statics:Map<string, Map<string, Field>> = new Map();
	private readonly shortNames:Map<string, string | null> = new Map();
	private readonly allNames:Set<string>;

	/**
	 * To find the one that was probably meant.
	 */
	public get classNames():string[]
	{
		return [...this.engine.names, ...this.shortNames.keys()];
	}

	public get wholeNames():string[]
	{
		return this.engine.names;
	}

	/**
	 * What the state of songs has, most scripts are for those.
	 */
	public getMainState():Map<string, Field>
	{
		const {states}:EngineTypes = this.engine;

		return this.getFields(states.includes('states.PlayState') ? 'states.PlayState' : states[0]!) ?? new Map();
	}

	public constructor(private readonly engine:EngineTypes)
	{
		this.allNames = new Set(engine.names);
		for (const name of engine.names)
		{
			const short:string = name.slice(name.lastIndexOf('.') + 1);
			// Two with the same name could be either
			this.shortNames.set(short, this.shortNames.has(short) ? null : name);
		}

		const game:Map<string, Field> = new Map();
		// Most scripts are for songs
		for (const state of engine.states.includes('states.PlayState') ? ['states.PlayState', ...engine.states] : engine.states)
			for (const [name, field] of this.getFields(state) ?? [])
				if (!game.has(name))
					game.set(name, field);
		this.fields.set(GAME, game);
	}

	/**
	 * The names of everything in it, null when that isn't known.
	 */
	public getAll({type, isClass}:Place):Map<string, Field> | null
	{
		if (!isClass)
			return this.getFields(type);

		let found:Map<string, Field> | undefined = this.statics.get(type);
		const info:TypeInfo | undefined = this.find(type);
		if (!found && info)
		{
			found = toMap(info.statics ?? []);
			this.statics.set(type, found);
		}

		return found ?? null;
	}

	/**
	 * The whole name of a class.
	 *
	 * @return Null when there's none, and undefined when it could be several.
	 */
	public findClass(name:string, imports:Map<string, string> = new Map()):string | null | undefined
	{
		const known:string | undefined = imports.get(name) ?? (Object.hasOwn(this.engine.classes, name) ? this.engine.classes[name] : undefined);
		if (known !== undefined)
			return known;
		if (this.allNames.has(name) || Object.hasOwn(this.engine.types, name))
			return name;

		// The name of the file can be in between, or missing
		const short:string = name.slice(name.lastIndexOf('.') + 1);
		const found:string | null | undefined = this.shortNames.get(short);

		return found === undefined ? null : found ?? undefined;
	}

	/**
	 * What a type stands for.
	 */
	public toPlace(type:string | undefined | null, imports?:Map<string, string>):Place | null
	{
		if (!type)
			return null;

		const isKnown = (name:string):boolean => Object.hasOwn(this.engine.types, name);
		const name:string = GROUPS.test(type) ? `flixel.group.${groupModule(type)}` : type;
		const found:string | null | undefined = isKnown(name) ? name : this.findClass(name.replace(/<.*/, ''), imports);
		const whole:string | null | undefined = found && Object.hasOwn(this.engine.aliases, found) ? this.engine.aliases[found] : found;

		return whole && isKnown(whole) && !TOO_GENERAL.has(whole) ? {type: GROUPS.test(type) ? type : whole, isClass: false} : null;
	}

	/**
	 * Follows it from the place it starts at.
	 */
	public follow(start:Place, steps:Step[], imports?:Map<string, string>):{ missing:Missing | null; field:Field | null; place:Place | null }
	{
		let place:Place | null = start;
		let field:Field | null = null;
		let type:string | undefined = start.type;
		for (const [index, {name, args}] of steps.entries())
		{
			if (name === '[]')
			{
				type = getItemType(type);
				field = type ? {name, type} : null;
				place = this.toPlace(type, imports);
				if (!type)
					return {missing: null, field: null, place: null};
				continue;
			}

			const all:Map<string, Field> | null = place && this.getAll(place);
			if (!place || !all)
				return {missing: null, field: null, place: null};

			field = all.get(name) ?? null;
			if (!field)
				return {missing: {index, place}, field: null, place: null};
			if (args !== undefined && field.args !== undefined)
			{
				const [least, most]:[number, number] = countArguments(field.args);
				if (args < least || args > most)
					return {missing: {index, place, field}, field, place: null};
			}
			// A function that isn't called can't have anything in it
			type = field.args !== undefined && args === undefined ? undefined : field.type;
			if (place.type !== GAME && type)
				type = this.fillIn(type, place.type);
			place = this.toPlace(type, imports);
		}

		return {missing: null, field: field && {...field, type}, place};
	}

	/**
	 * `T` in a group of notes is a note.
	 */
	private fillIn(type:string, owner:string):string
	{
		const item:string | undefined = GROUPS.exec(owner)?.[2];

		return item ? type.replace(/\bT\b/g, item) : type;
	}

	private getFields(type:string):Map<string, Field> | null
	{
		const name:string = GROUPS.test(type) ? `flixel.group.${groupModule(type)}` : type;
		const known:Map<string, Field> | undefined = this.fields.get(name);
		if (known)
			return known;

		const info:TypeInfo | undefined = this.find(name);
		if (!info)
			return null;

		const parent:Map<string, Field> | null = info.parent ? this.getFields(info.parent) : new Map();
		// Something it extends isn't known, so it could have anything
		if (!parent)
			return null;

		const all:Map<string, Field> = new Map([...parent, ...toMap(info.fields)]);
		this.fields.set(name, all);

		return all;
	}

	private find(name:string):TypeInfo | undefined
	{
		return Object.hasOwn(this.engine.types, name) ? this.engine.types[name] : undefined;
	}
}

function groupModule(type:string):string
{
	const name:string = GROUPS.exec(type)![1]!;
	const module:string = name.startsWith('FlxTypedSprite') ? name.replace('Typed', '') : name === 'FlxTypedContainer' ? 'FlxContainer' : 'FlxGroup';

	return `${module}.${name}`;
}

function getItemType(type:string | undefined):string | undefined
{
	if (!type)
		return undefined;

	return /^Array<(.+)>$/.exec(type)?.[1] ?? /Map<\w+, ?(.+)>$/.exec(type)?.[1] ?? undefined;
}

function toMap(rows:FieldRow[]):Map<string, Field>
{
	return new Map(rows.map(([name, type, args]) => [name, {name, ...(type ? {type} : {}), ...(args === undefined ? {} : {args})}]));
}

/**
 * Splits `a:Int, ?b:Map<Int, Bool> = null`.
 */
export function readArguments(text:string):Argument[]
{
	const parts:string[] = [];
	let depth:number = 0;
	let start:number = 0;
	for (let i:number = 0; i < text.length; i++)
	{
		if ('<([{'.includes(text[i]!))
			depth++;
		else if (')]}'.includes(text[i]!) || (text[i] === '>' && text[i - 1] !== '-'))
			depth--;
		else if (text[i] === ',' && depth === 0)
		{
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));

	return parts.map((part) => part.trim()).filter((part) => part !== '').map((part) =>
	{
		const [, question, name, type, value]:string[] = /^(\??)\s*(?:\.\.\.)?(\w+)\s*(?::([^=]*))?(=.*)?$/s.exec(part) ?? [];

		return {name: name ?? part, ...(type ? {type: type.trim()} : {}), isOptional: question === '?' || value !== undefined || /^Null</.test(type ?? '') || part.includes('...')};
	});
}

export function countArguments(text:string):[least:number, most:number]
{
	const args:Argument[] = readArguments(text);

	return [args.reduce((least, {isOptional}, index) => isOptional ? least : index + 1, 0), text.includes('...') || /\bhaxe\.(Rest|extern\.Rest)</.test(text) ? Infinity : args.length];
}

export function toScriptNames(fields:Map<string, Field>):ScriptName[]
{
	return Array.from(fields.values(), ({name, args}) => args === undefined ? {name} : {name, args});
}
