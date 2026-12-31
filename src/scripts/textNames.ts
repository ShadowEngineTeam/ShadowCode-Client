import type { ScriptLanguage } from './scriptNames';

export interface TextName
{
	name:string;
	type?:string;
}

/**
 * How shaders call what the functions are named after.
 */
const KINDS:[pattern:RegExp, kind:string, array:string][] = [
	[/^float$/, 'Float', 'FloatArray'],
	[/^int$/, 'Int', 'IntArray'],
	[/^bool$/, 'Bool', 'BoolArray'],
	[/^(vec|mat)\d/, 'FloatArray', 'FloatArray'],
	[/^ivec\d$/, 'IntArray', 'IntArray'],
	[/^bvec\d$/, 'BoolArray', 'BoolArray'],
	[/^sampler2D$/, 'Sampler2D', 'Sampler2D']
];

const VALUE:string = '(Float|Int|Bool|Sampler2D)(Array)?';
const SHADER_CALL:Record<ScriptLanguage, RegExp> = {
	hscript: new RegExp(`\\.[gs]et${VALUE}\\(\\s*["']\\w*$`),
	lua: new RegExp(`\\b[gs]etShader${VALUE}\\(\\s*["'][^"']*["']\\s*,\\s*["']\\w*$`)
};

/**
 * The names that fit into the text the cursor is in, like the variables of shaders for `getFloat("`.
 *
 * @param before The line up to the cursor.
 * @param getShaders The code of the shaders that the mod has.
 * @param classes The whole names of the ones that the engine has.
 */
export async function findTextNames(before:string, code:string, language:ScriptLanguage, getShaders:()=>Promise<string[]>, classes:string[] = []):Promise<TextName[]>
{
	if (language === 'lua' && /\b(?:\w+FromClass\s*\(|createInstance\s*\(\s*["'][^"']*["']\s*,)\s*["'][\w.]*$/.test(before))
		return classes.map((name) => ({name}));

	const shader:RegExpExecArray | null = SHADER_CALL[language].exec(before);
	if (shader)
	{
		const kind:string = shader[1]! + (shader[2] ?? '');

		// Scripts can have the code of one in a text
		return unique([code, ...await getShaders()].flatMap(findUniforms).filter((uniform) => uniform.kind === kind));
	}

	if (/\b(?:[gs]et|remove)Var\(\s*["']\w*$/.test(before))
		return unique(Array.from(code.matchAll(/\bsetVar\(\s*["'](\w+)["']/g), ([, name]) => ({name: name!})));

	// Sprites and texts that the script made
	if (language === 'lua' && /\b(?!make)\w*(?:Lua|Shader|Object|Anim|Text|Tween|Sprite|Canvas|canvas|Flicker|flicker|Graphic|Scroll|Blend|Clicked|Screen|Overlap)\w*\(\s*["']\w*$/.test(before))
		return unique(Array.from(code.matchAll(/\bmake\w+\(\s*["'](\w+)["']/g), ([, name]) => ({name: name!})));

	return [];
}

export function findUniforms(code:string):{ name:string; type:string; kind:string }[]
{
	return Array.from(code.matchAll(/\buniform\s+(?:(?:low|medium|high)p\s+)?(\w+)\s+([^;]+);/g)).flatMap(([, type = '', names = '']) =>
	{
		const found = KINDS.find(([pattern]) => pattern.test(type));
		if (!found)
			return [];

		return names.split(',').flatMap((part) =>
		{
			const [, name, size]:string[] = /^\s*(\w+)\s*(\[)?/.exec(part) ?? [];

			// These are set by OpenFL itself
			return name && !name.startsWith('openfl_') ? [{name, type: size ? `${type}[]` : type, kind: size ? found[2] : found[1]}] : [];
		});
	});
}

const unique = <T extends TextName>(names:T[]):T[] => [...new Map(names.map((entry) => [entry.name, entry])).values()];
