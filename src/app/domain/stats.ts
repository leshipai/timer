import { Bar, BarSize, chartBars } from '@app/domain/chart';
import { Milliseconds } from '@app/domain/date-time';
import { Task } from '@app/domain/task';
import { isNumber } from '@app/utils/assert';
import { addDays } from 'date-fns/addDays';
import { addMonths } from 'date-fns/addMonths';
import { addWeeks } from 'date-fns/addWeeks';
import { differenceInCalendarDays } from 'date-fns/differenceInCalendarDays';
import { startOfDay } from 'date-fns/startOfDay';
import { startOfMonth } from 'date-fns/startOfMonth';
import { startOfWeek } from 'date-fns/startOfWeek';

/** The `[from, to)` of the day `now` is in */
export const dayRange = (now: Milliseconds): [Milliseconds, Milliseconds] => {
  const from = startOfDay(now).valueOf();
  return [from, addDays(from, 1).valueOf()];
};
/** The `[from, to)` of the week `now` is in, starting on Monday */
export const weekRange = (now: Milliseconds): [Milliseconds, Milliseconds] => {
  const from = startOfWeek(now, { weekStartsOn: 1 }).valueOf();
  return [from, addWeeks(from, 1).valueOf()];
};
/** The `[from, to)` of the month `now` is in */
export const monthRange = (now: Milliseconds): [Milliseconds, Milliseconds] => {
  const from = startOfMonth(now).valueOf();
  return [from, addMonths(from, 1).valueOf()];
};

/** The time one task tracked in `[from, to)`, a running session counted up to `now` */
const trackedTaskDuration = (task: Task, from: Milliseconds, to: Milliseconds, now: Milliseconds): Milliseconds => {
  let total = 0;
  for (const session of task.sessions) {
    const end = isNumber(session.end) ? session.end : now;
    if (end <= from || session.start >= to) continue;
    total += Math.min(end, to) - Math.max(session.start, from);
  }
  return total;
};

/**
 * The time the tasks tracked in `[from, to)`, a running session counted up to `now`.
 * The bar charts leave running sessions out, so the stats cards use this one.
 */
export const trackedDuration = (
  tasks: readonly Task[],
  from: Milliseconds,
  to: Milliseconds,
  now: Milliseconds,
): Milliseconds => {
  let total = 0;
  for (const task of tasks) total += trackedTaskDuration(task, from, to, now);
  return total;
};

/** The tasks with time tracked in `[from, to)`, each with that time, longest first */
export const trackedPerTask = (
  tasks: readonly Task[],
  from: Milliseconds,
  to: Milliseconds,
  now: Milliseconds,
): { task: Task; duration: Milliseconds }[] =>
  tasks
    .map((task) => ({ task, duration: trackedTaskDuration(task, from, to, now) }))
    .filter((entry) => entry.duration > 0)
    .sort((a, b) => b.duration - a.duration);

/** The tasks with every running session closed at `now`, so `chartBars` counts its time too */
export const withRunningSessionsClosed = (tasks: readonly Task[], now: Milliseconds): Task[] =>
  tasks.map((task) =>
    task.sessions.some((session) => !isNumber(session.end))
      ? {
          ...task,
          sessions: task.sessions.map((session) =>
            isNumber(session.end) ? session : { start: session.start, end: now },
          ),
        }
      : task,
  );

/** Bars of one size with the running sessions closed at `now` */
export const chartBarsNow = (
  tasks: readonly Task[],
  size: BarSize,
  from: Milliseconds,
  to: Milliseconds,
  now: Milliseconds,
): Bar[] => chartBars(withRunningSessionsClosed(tasks, now), size, from, to);

/** The days of an ongoing period, today included: at least 1 */
export const elapsedDays = (from: Milliseconds, to: Milliseconds, now: Milliseconds): number =>
  Math.max(1, differenceInCalendarDays(Math.min(now, to), from) + 1);

/** The longest bar, or `undefined` when every bar is empty */
export const busiestBar = (bars: readonly Bar[]): Bar | undefined =>
  bars.reduce<Bar | undefined>((best, bar) => (!best || bar.duration > best.duration ? bar : best), undefined);
