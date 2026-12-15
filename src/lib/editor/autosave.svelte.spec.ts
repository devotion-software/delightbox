import { describe, expect, it, vi } from 'vitest';
import { Autosave } from './autosave.svelte.ts';

describe('autosave', () => {
	it('waits for a pause, then saves only the latest value', async () => {
		vi.useFakeTimers();
		const saved: number[] = [];
		const a = new Autosave<number>(0, (v: number) => Promise.resolve(saved.push(v)), 500);
		a.changed(1);
		a.changed(2);
		expect(a.status).toBe('waiting');
		await vi.advanceTimersByTimeAsync(600);
		expect(saved).toEqual([2]);
		expect(a.status).toBe('saved');
		a.changed(2);
		await vi.advanceTimersByTimeAsync(600);
		expect(saved).toEqual([2]);
		vi.useRealTimers();
	});

	it('keeps a failed value to save again, and flushes on demand', async () => {
		let fail = true;
		const saved: number[] = [];
		const a = new Autosave<number>(0, (v: number) => {
			if (fail) return Promise.reject(new Error('offline'));
			saved.push(v);
			return Promise.resolve();
		});
		a.changed(5);
		await a.flush();
		expect(a.status).toBe('failed');
		expect(a.error).toBe('offline');
		fail = false;
		await a.flush();
		expect(saved).toEqual([5]);
		expect(a.status).toBe('saved');
	});
});
