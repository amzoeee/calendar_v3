import { describe, expect, it } from 'vitest';
import { planTaskNumbers, type NumberedTask } from './taskNumbers';

/** Applies a plan, the way assignTaskNumbers writes it. */
function apply(tasks: NumberedTask[]): NumberedTask[] {
  const plan = planTaskNumbers(tasks);
  return tasks.map((t) => (plan.has(t.id) ? { ...t, number: plan.get(t.id)! } : t));
}

const numbers = (tasks: NumberedTask[]) => Object.fromEntries(tasks.map((t) => [t.id, t.number]));

describe('planTaskNumbers', () => {
  it('numbers new tasks from 1, oldest first', () => {
    const tasks = apply([
      { id: 10, number: null, listed: true },
      { id: 11, number: null, listed: true },
      { id: 12, number: null, listed: true },
    ]);
    expect(numbers(tasks)).toEqual({ 10: 1, 11: 2, 12: 3 });
  });

  it('gives a new task the smallest free number', () => {
    const tasks = apply([
      { id: 1, number: 1, listed: true },
      { id: 3, number: 3, listed: true },
      { id: 4, number: null, listed: true },
      { id: 5, number: null, listed: true },
    ]);
    expect(numbers(tasks)).toEqual({ 1: 1, 3: 3, 4: 2, 5: 4 });
  });

  it('keeps everyone else’s number when one is completed or removed', () => {
    let tasks = apply([
      { id: 1, number: null, listed: true },
      { id: 2, number: null, listed: true },
      { id: 3, number: null, listed: true },
    ]);
    // Complete 2, remove 1.
    tasks = apply([{ ...tasks[1], listed: false }, tasks[2]]);
    expect(numbers(tasks)).toEqual({ 2: null, 3: 3 });

    // The next new task fills the lowest gap.
    tasks = apply([...tasks, { id: 4, number: null, listed: true }]);
    expect(numbers(tasks)).toEqual({ 2: null, 3: 3, 4: 1 });
  });

  it('leaves a settled list alone', () => {
    expect(planTaskNumbers([
      { id: 1, number: 2, listed: true },
      { id: 2, number: 1, listed: true },
      { id: 3, number: null, listed: false },
    ]).size).toBe(0);
  });

  it('takes the number off a task nested under another', () => {
    expect(numbers(apply([{ id: 1, number: 4, listed: false }]))).toEqual({ 1: null });
  });

  it('renumbers a duplicate rather than keeping both', () => {
    expect(numbers(apply([
      { id: 1, number: 2, listed: true },
      { id: 2, number: 2, listed: true },
    ]))).toEqual({ 1: 2, 2: 1 });
  });
});
