import { expect, test, vi } from 'vitest';

vi.mock('@codingame/monaco-vscode-api/vscode/vs/base/browser/dom', () => ({}));
vi.mock('@codingame/monaco-vscode-api/vscode/vs/base/browser/touch', () => ({}));

const {PixelCounter, ScrollMove} = await import('./scrolling');

test('slow moves add up in both directions', () =>
{
	for (const direction of [1, -1])
	{
		const counter = new PixelCounter();
		let sum:number = 0;
		for (let i:number = 0; i < 40; i++)
			sum += counter.add(0.25 * direction);
		expect(sum).toBe(10 * direction);
	}
});

test('a sideways move never scrolls up', () =>
{
	const move = new ScrollMove();
	let [sumX, sumY]:[number, number] = [0, 0];
	for (let i:number = 0; i < 100; i++)
	{
		const [x, y] = move.add(1.5, i % 2 ? 0.6 : -0.6);
		sumX += x;
		sumY += y;
	}
	expect([sumX, sumY]).toEqual([150, 0]);
});
