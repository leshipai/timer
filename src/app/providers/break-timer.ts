import { computed, inject, Service, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Milliseconds } from '@app/domain/date-time';
import { isTaskRunning } from '@app/domain/task';
import { isNumber } from '@app/utils/assert';
import { pad2 } from '@app/utils/number';
import { interval } from 'rxjs';
import { AppStore } from './state';

const MINUTE = 60_000;
const TICK_MS = 1000;
/** How long a reminder stays on the screen */
const SNACKBAR_MS = 10_000;

export type BreakTimerPhase = 'off' | 'work' | 'break';

/** `12:04`, or `1:02:03` past an hour */
export const formatCountdown = (value: Milliseconds): string => {
  const seconds = Math.max(0, Math.ceil(value / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}:${pad2(minutes)}:${pad2(seconds % 60)}` : `${minutes}:${pad2(seconds % 60)}`;
};

/**
 * Counts the work interval of the running session, reminds once per session with a snack bar and a
 * desktop notification, and with `autoStop` stops the session and counts the break down instead.
 * The timer only reads the store: starting and stopping tasks stays where it was.
 */
@Service()
export class BreakTimer {
  private store = inject(AppStore);
  private snackBar = inject(MatSnackBar);

  /** What the countdown shows right now */
  readonly phase = signal<BreakTimerPhase>('off');
  /** Milliseconds left in the current phase */
  readonly remaining = signal<Milliseconds>(0);

  /** The start of the running session the work interval counts from */
  private workStart: Milliseconds | undefined;
  /** The session the reminder has already fired for, so one session reminds once */
  private firedFor: Milliseconds | undefined;
  /** When the current break started, `undefined` outside a break */
  private breakStart: Milliseconds | undefined;

  readonly active = computed(() => this.phase() !== 'off');
  /** What the drawer's Settings button says about the timer, or just `Settings` while it is off */
  readonly tooltip = computed(() => {
    const phase = this.phase();
    if (phase === 'work') return `Break in ${formatCountdown(this.remaining())}`;
    if (phase === 'break') return `Break ends in ${formatCountdown(this.remaining())}`;
    return 'Settings';
  });

  constructor() {
    interval(TICK_MS)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.tick());
  }

  /** Ends the break and goes back to watching the work interval */
  skipBreak(): void {
    this.breakStart = undefined;
    this.setPhase('off', 0);
  }

  /** Asks for permission to show desktop notifications; `unsupported` without the Notification API */
  async requestNotifications(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof Notification === 'undefined') return 'unsupported';
    try {
      return await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }

  private tick(): void {
    const now = Date.now();
    const { enabled, workIntervalMinutes, breakMinutes, autoStop } = this.store.settings().breakTimer;
    const runningStart = this.runningSessionStart();

    if (!enabled) return this.clear();

    // A running session cancels the break: work starts again
    if (runningStart !== undefined) this.breakStart = undefined;

    if (this.breakStart !== undefined) {
      const remaining = this.breakStart + breakMinutes * MINUTE - now;
      if (remaining <= 0) {
        this.breakStart = undefined;
        this.setPhase('off', 0);
        this.remind('Break is over', 'Ready for the next interval?');
      } else {
        this.setPhase('break', remaining);
      }
      return;
    }

    if (runningStart === undefined) {
      this.clear();
      return;
    }

    if (this.workStart !== runningStart) {
      this.workStart = runningStart;
      this.firedFor = undefined;
    }
    const remaining = runningStart + workIntervalMinutes * MINUTE - now;
    if (remaining > 0) return this.setPhase('work', remaining);
    if (this.firedFor === runningStart) return this.setPhase('off', 0);

    // The interval is over: one reminder for this session, even when the settings change after it
    this.firedFor = runningStart;
    if (autoStop) {
      this.stopRunningSessions(now);
      this.breakStart = now;
      this.setPhase('break', breakMinutes * MINUTE);
      this.remind('Break time', `You've been working for ${workIntervalMinutes} minutes. The session was stopped.`);
    } else {
      this.setPhase('off', 0);
      this.remind('Break time', `You've been working for ${workIntervalMinutes} minutes.`);
    }
  }

  /** The start of the earliest running session, or `undefined` while nothing runs */
  private runningSessionStart(): Milliseconds | undefined {
    let start: Milliseconds | undefined;
    for (const task of this.store.allTasks()) {
      for (const session of task.sessions) {
        if (!isNumber(session.end) && (start === undefined || session.start < start)) start = session.start;
      }
    }
    return start;
  }

  private stopRunningSessions(timestamp: Milliseconds): void {
    for (const task of this.store.allTasks()) {
      if (isTaskRunning(task)) this.store.stopTask(task.id, timestamp);
    }
  }

  private clear(): void {
    this.workStart = undefined;
    this.firedFor = undefined;
    this.breakStart = undefined;
    this.setPhase('off', 0);
  }

  private setPhase(phase: BreakTimerPhase, remaining: Milliseconds): void {
    this.phase.set(phase);
    this.remaining.set(remaining);
  }

  private remind(title: string, body: string): void {
    this.snackBar.open(title, 'Dismiss', { duration: SNACKBAR_MS });
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body });
      } catch {
        // The browser may refuse the notification anyway, for example on some mobile browsers
      }
    }
  }
}
