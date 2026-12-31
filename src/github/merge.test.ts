import { expect, test } from 'vitest';
import { compare, mergeLists } from './merge';

test('files', () =>
{
	expect(compare('a', 'a', null)).toBe('same');
	expect(compare('new', 'old', 'old')).toBe('upload');
	expect(compare('old', 'new', 'old')).toBe('download');
	expect(compare('b', 'c', 'a')).toBe('ask');
	// The first time
	expect(compare('a', null, null)).toBe('upload');
	expect(compare(null, 'a', null)).toBe('download');
	expect(compare('a', 'b', null)).toBe('ask');
});

test('lists', () =>
{
	expect(mergeLists(['a', 'new'], ['a', 'other'], ['a'])).toEqual(['a', 'new', 'other']);
	expect(mergeLists(['a'], ['a', 'removed'], ['a', 'removed'])).toEqual(['a']);
	expect(mergeLists(['a', 'removed'], ['a'], ['a', 'removed'])).toEqual(['a']);
});
