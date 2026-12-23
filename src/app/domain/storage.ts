import { makeTaskId, Session, Task, TaskState } from '@app/domain/task';
import { NormalizedTasks } from '@app/providers/state';
import { assertNever, isNumber, isTruthy } from '@app/utils/assert';
import { millisecondsToSeconds } from 'date-fns/millisecondsToSeconds';
import { secondsToMilliseconds } from 'date-fns/secondsToMilliseconds';
import { Seconds } from './date-time';

type AppTasks = NormalizedTasks;
type StoredTasks = LegacyGames | StoredTasksV1 | StoredTasksV2;
type LatestStoredTasks = StoredTasksV2;

// Legacy
type LegacyGame = {
  id: string;
  state: 'active' | 'finished' | 'dropped' | 'hold' | 'wish';
  title: string;
  sessions: { start: number; stop: number }[];
};
type LegacyGames = LegacyGame[];
const fromLegacyGames = (data: LegacyGames): NormalizedTasks => {
  const game = data[0];
  if (
    game &&
    (typeof game.id !== 'string' ||
      !['active', 'finished', 'dropped', 'hold', 'wish'].includes(game.state) ||
      typeof game.title !== 'string')
  ) {
    throw new Error('Invalid legacy format');
  } else {
    const tasks: Task[] = data.map((game) => ({
      id: makeTaskId(),
      name: game.title,
      state: (
        {
          active: TaskState.active,
          finished: TaskState.finished,
          dropped: TaskState.dropped,
          hold: TaskState.active,
          wish: TaskState.active,
        } as const
      )[game.state],
      sessions: game.sessions.map(
        (session): Session => ({
          start: session.start,
          end: isNumber(session.stop) ? session.stop : undefined,
        }),
      ),
    }));
    return Object.fromEntries(tasks.map((task) => [task.id, task] as const));
  }
};

// V1
type StoredSessionV1 = [Seconds, Seconds] | [Seconds, null];
enum StoredTaskStateV1 {
  active,
  finished,
  dropped,
}
type StoredTaskV1 = {
  id: string;
  name: string;
  state: StoredTaskStateV1;
  sessions: StoredSessionV1[];
};
export type StoredTasksV1 = {
  version: 1;
  value: StoredTaskV1[];
};
// V2 adds the task a subtask hangs under; every other field is as in V1
type StoredTaskV2 = StoredTaskV1 & { parentId?: string };
export type StoredTasksV2 = {
  version: 2;
  value: StoredTaskV2[];
};
const appTaskStateToStoredTaskStateV1 = (state: TaskState): StoredTaskStateV1 => {
  switch (state) {
    case TaskState.active:
      return StoredTaskStateV1.active;
    case TaskState.dropped:
      return StoredTaskStateV1.dropped;
    case TaskState.finished:
      return StoredTaskStateV1.finished;
    default:
      return assertNever(state);
  }
};
const storedTaskStateToAppTaskStateV1 = (state: StoredTaskStateV1): TaskState => {
  switch (state) {
    case StoredTaskStateV1.active:
      return TaskState.active;
    case StoredTaskStateV1.dropped:
      return TaskState.dropped;
    case StoredTaskStateV1.finished:
      return TaskState.finished;
    default:
      return assertNever(state);
  }
};

const appSessionToStoredSession = (session: Session): StoredSessionV1 => [
  millisecondsToSeconds(session.start),
  isNumber(session.end) ? millisecondsToSeconds(session.end) : null,
];
const storedSessionToAppSession = (storedSession: StoredSessionV1): Session =>
  storedSession[1] === null
    ? { start: secondsToMilliseconds(storedSession[0]) }
    : { start: secondsToMilliseconds(storedSession[0]), end: secondsToMilliseconds(storedSession[1]) };

export const toStoredTasks = (appTasks: AppTasks): LatestStoredTasks => ({
  version: 2,
  value: Object.keys(appTasks)
    .map((id) => {
      const task = appTasks[id];
      if (!task) return null;
      return {
        id,
        name: task.name,
        state: appTaskStateToStoredTaskStateV1(task.state),
        sessions: task.sessions.map(appSessionToStoredSession),
        ...(task.parentId ? { parentId: task.parentId } : {}),
      };
    })
    .filter(isTruthy),
});

/** V1 has no subtasks; V2 carries `parentId` when the task hangs under a general one */
const fromStoredTasksV1OrV2 = (storedTasks: StoredTasksV1 | StoredTasksV2): AppTasks => {
  const tasks: Task[] = storedTasks.value.map((task) => {
    const parentId = (task as StoredTaskV2).parentId;
    return {
      id: task.id,
      name: task.name,
      state: storedTaskStateToAppTaskStateV1(task.state),
      sessions: task.sessions.map(storedSessionToAppSession),
      ...(typeof parentId === 'string' && parentId ? { parentId } : {}),
    };
  });
  return Object.fromEntries(tasks.map((task) => [task.id, task] as const));
};

// Public

export const fromStoredTasks = (storedTasks: StoredTasks): AppTasks => {
  if (Array.isArray(storedTasks)) {
    return fromLegacyGames(storedTasks);
  }
  const version = storedTasks.version;
  switch (version) {
    case 1:
    case 2:
      return fromStoredTasksV1OrV2(storedTasks);
    default:
      return assertNever(version);
  }
};
