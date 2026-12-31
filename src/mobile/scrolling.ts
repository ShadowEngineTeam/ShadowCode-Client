import { scheduleAtNextAnimationFrame } from '@codingame/monaco-vscode-api/vscode/vs/base/browser/dom';
import { EventType, Gesture } from '@codingame/monaco-vscode-api/vscode/vs/base/browser/touch';
import type { IDisposable } from '@codingame/monaco-vscode-api/vscode/vs/base/common/lifecycle';

/**
 * How far a finger moves before it's clear if that's up and down or to the side.
 */
const LOCK_DISTANCE:number = 6;

/**
 * A finger that rested this long before it's lifted doesn't continue to scroll.
 */
const REST_TIME:number = 60;

/**
 * How long continued scrolling takes to get about three times slower, like Android does it.
 */
const SLOWDOWN:number = 325;
const MIN_SPEED:number = 0.03;

interface TouchData
{
	initialTarget:EventTarget;
	rollingTimestamps:number[];
	rollingPageX:number[];
	rollingPageY:number[];
}

interface GestureEvent extends Event
{
	initialTarget?:EventTarget;
	translationX:number;
	translationY:number;
}

/**
 * What the class has, TypeScript only shows a part of it.
 */
interface GestureInternals
{
	activeTouches:Record<string, TouchData>;
	handle:IDisposable | null;
	dispatched:boolean;
	onTouchStart(event:TouchEvent):void;
	onTouchMove(event:TouchEvent):void;
	onTouchEnd(targetWindow:Window, event:TouchEvent):void;
	dispatchEvent(event:GestureEvent):void;
	newGestureEvent(type:string, target?:EventTarget):GestureEvent;
	inertia(targetWindow:Window, targets:HTMLElement[], time:number, speedX:number, directionX:number, x:number, speedY:number, directionY:number, y:number):void;
}

/**
 * Scrolling can only be at whole pixels, so the rest waits for the next move. Without that a slow finger doesn't scroll at all.
 */
export class PixelCounter
{
	private rest:number = 0;

	public add(distance:number):number
	{
		this.rest += distance;
		const whole:number = Math.trunc(this.rest);
		this.rest -= whole;

		return whole;
	}
}

/**
 * Only scrolls in the direction that the finger started with, a finger never moves in a straight line.
 */
export class ScrollMove
{
	private readonly x:PixelCounter = new PixelCounter();
	private readonly y:PixelCounter = new PixelCounter();
	private movedX:number = 0;
	private movedY:number = 0;
	private direction:'x' | 'y' | null = null;

	public add(x:number, y:number):[number, number]
	{
		if (this.direction === null)
		{
			this.movedX += x;
			this.movedY += y;
			if (Math.hypot(this.movedX, this.movedY) < LOCK_DISTANCE)
				return [0, 0];

			this.direction = Math.abs(this.movedX) > Math.abs(this.movedY) ? 'x' : 'y';
			x = this.movedX;
			y = this.movedY;
		}

		return this.direction === 'x' ? [this.x.add(x), 0] : [0, this.y.add(y)];
	}

	public get isSideways():boolean
	{
		return this.direction === 'x';
	}
}

let isContinuing:boolean = false;

/**
 * Whether it still scrolls from the last swipe, a tap only stops it then.
 */
export function isScrolling():boolean
{
	return isContinuing;
}

/**
 * VS Code scrolls with its own code for touch everywhere, and that has problems on phones.
 */
export function fixScrolling():void
{
	const gesture:GestureInternals = Gesture.prototype as unknown as GestureInternals;
	const {onTouchStart, onTouchMove, onTouchEnd, dispatchEvent}:GestureInternals = gesture;
	let move:ScrollMove = new ScrollMove();
	let parents:Node[] = [];
	let isStopping:boolean = false;
	let scrolled:HTMLElement[] = [];

	/**
	 * Lines are removed while they are outside of the screen, but the finger still belongs to the one it started on.
	 */
	function replaceTarget(touches:Record<string, TouchData>):void
	{
		for (const data of Object.values(touches))
			if (!(data.initialTarget as Node).isConnected)
				data.initialTarget = parents.find((parent) => parent.isConnected) ?? document.body;
	}

	gesture.onTouchStart = function(event)
	{
		// Only there, buttons and such still work
		isStopping = isContinuing && scrolled.some((element) => event.composedPath().includes(element));
		isContinuing = false;
		move = new ScrollMove();

		// Touches that the system took over never ended
		const current:Set<string> = new Set(Array.from(event.touches, (touch) => String(touch.identifier)));
		for (const id of Object.keys(this.activeTouches))
			if (!current.has(id))
				delete this.activeTouches[id];

		const target:EventTarget = event.composedPath()[0]!;
		parents = event.composedPath().filter((parent):parent is Node => parent instanceof Node);
		if (event.touches.length === 1)
		{
			// The document doesn't get these from removed elements
			const listeners:AbortController = new AbortController();
			const forward = (name:'touchmove' | 'touchend', handle:(event:TouchEvent)=>void):void =>
				target.addEventListener(name, (moved) =>
				{
					if (!(target as Node).isConnected)
						handle(moved as TouchEvent);
				}, {passive: false, signal: listeners.signal});
			forward('touchmove', (moved) => this.onTouchMove(moved));
			forward('touchend', (ended) => this.onTouchEnd(window, ended));
			for (const name of ['touchend', 'touchcancel'])
				target.addEventListener(name, () => listeners.abort(), {signal: listeners.signal});
		}

		onTouchStart.call(this, event);
	};

	gesture.onTouchMove = function(event)
	{
		replaceTarget(this.activeTouches);
		onTouchMove.call(this, event);
	};

	gesture.onTouchEnd = function(targetWindow, event)
	{
		replaceTarget(this.activeTouches);
		for (const {rollingTimestamps, rollingPageX, rollingPageY} of Object.values(this.activeTouches))
		{
			if (Date.now() - rollingTimestamps.at(-1)! < REST_TIME)
				continue;

			rollingPageX.fill(rollingPageX.at(-1)!);
			rollingPageY.fill(rollingPageY.at(-1)!);
		}
		onTouchEnd.call(this, targetWindow, event);
	};

	gesture.dispatchEvent = function(event)
	{
		if (event.type === EventType.Tap && isStopping)
		{
			this.dispatched = true;
			return;
		}

		if (event.type === EventType.Change)
			[event.translationX, event.translationY] = move.add(event.translationX, event.translationY);
		dispatchEvent.call(this, event);
	};

	gesture.inertia = function(targetWindow, targets, time, speedX, directionX, _x, speedY, directionY)
	{
		const isSideways:boolean = move.isSideways;
		scrolled = targets;
		const pixels:PixelCounter = new PixelCounter();
		let speed:number = isSideways ? speedX * directionX : speedY * directionY;
		let last:number = time;
		const step = ():void =>
		{
			const now:number = Date.now();
			const passed:number = now - last;
			last = now;
			speed *= Math.exp(-passed / SLOWDOWN);
			isContinuing = Math.abs(speed) > MIN_SPEED;
			if (!isContinuing)
				return;

			const event:GestureEvent = this.newGestureEvent(EventType.Change);
			const distance:number = pixels.add(speed * passed);
			event.translationX = isSideways ? distance : 0;
			event.translationY = isSideways ? 0 : distance;
			targets.forEach((target) => target.dispatchEvent(event));
			this.handle = scheduleAtNextAnimationFrame(targetWindow, step);
		};

		// Both samples can be from the same moment
		if (Number.isFinite(speed) && Math.abs(speed) > MIN_SPEED)
		{
			isContinuing = true;
			this.handle = scheduleAtNextAnimationFrame(targetWindow, step);
		}
	};
}
