import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatCard, MatCardContent, MatCardHeader, MatCardTitle } from '@angular/material/card';
import { MatToolbar } from '@angular/material/toolbar';
import { DurationComponent } from '@app/directives/duration';
import { Bar, BarSize } from '@app/domain/chart';
import { DurationFn, Milliseconds, formatDurationShort } from '@app/domain/date-time';
import {
  busiestBar,
  chartBarsNow,
  dayRange,
  elapsedDays,
  monthRange,
  trackedDuration,
  trackedPerTask,
  weekRange,
} from '@app/domain/stats';
import { AppStore } from '@app/providers/state';
import { format } from 'date-fns/format';
import { startOfDay } from 'date-fns/startOfDay';
import { subDays } from 'date-fns/subDays';
import { subMonths } from 'date-fns/subMonths';
import { subWeeks } from 'date-fns/subWeeks';
import { interval } from 'rxjs';
import { StatsChartComponent } from './stats-chart/stats-chart';

type Granularity = Exclude<BarSize, 'hour'>;

/** The chart shows this many bars of the selected granularity */
const CHART_COUNT: Record<Granularity, number> = { day: 30, week: 12, month: 12 };
/** How often the averages and the chart follow a running session */
const TICK_MS = 30_000;

@Component({
  selector: 'screen-stats',
  templateUrl: './screen-stats.html',
  styleUrls: ['./screen-stats.scss'],
  imports: [
    MatToolbar,
    MatCard,
    MatCardHeader,
    MatCardTitle,
    MatCardContent,
    MatButtonToggleGroup,
    MatButtonToggle,
    MatButton,
    DurationComponent,
    StatsChartComponent,
  ],
})
export default class ScreenStatsComponent {
  private store = inject(AppStore);

  /** Ticks twice a minute, so the averages and the chart follow a running session */
  private now = signal(Date.now());
  private granularity = signal<Granularity>('day');
  /** The day the task list shows: the day picked in the daily chart, or today while nothing is picked */
  private pickedDay = signal<Milliseconds | undefined>(undefined);

  // The card totals tick every second through the duration component: their ranges come from its own `now`
  private todayDuration = computed<DurationFn>(() => {
    const tasks = this.store.allTasks();
    return (now) => {
      const [from, to] = dayRange(now);
      return trackedDuration(tasks, from, to, now);
    };
  });
  private weekDuration = computed<DurationFn>(() => {
    const tasks = this.store.allTasks();
    return (now) => {
      const [from, to] = weekRange(now);
      return trackedDuration(tasks, from, to, now);
    };
  });
  private monthDuration = computed<DurationFn>(() => {
    const tasks = this.store.allTasks();
    return (now) => {
      const [from, to] = monthRange(now);
      return trackedDuration(tasks, from, to, now);
    };
  });

  private yesterdayTotal = computed(() => {
    const now = this.now();
    const [from, to] = dayRange(subDays(now, 1).valueOf());
    return trackedDuration(this.store.allTasks(), from, to, now);
  });
  private weekAverage = computed(() => {
    const now = this.now();
    const [from, to] = weekRange(now);
    return trackedDuration(this.store.allTasks(), from, to, now) / elapsedDays(from, to, now);
  });
  private monthAverage = computed(() => {
    const now = this.now();
    const [from, to] = monthRange(now);
    return trackedDuration(this.store.allTasks(), from, to, now) / elapsedDays(from, to, now);
  });
  /** The best day of the period, such as `Tuesday · 6h 40m`, or nothing when the period is empty */
  private weekBestDay = computed(() => this.bestDay('week'));
  private monthBestDay = computed(() => this.bestDay('month'));

  private chartRange = computed<[number, number]>(() => {
    const now = this.now();
    switch (this.granularity()) {
      case 'day': {
        const [from] = dayRange(subDays(now, CHART_COUNT.day - 1).valueOf());
        return [from, dayRange(now)[1]];
      }
      case 'week': {
        const [from] = weekRange(subWeeks(now, CHART_COUNT.week - 1).valueOf());
        return [from, weekRange(now)[1]];
      }
      default: {
        const [from] = monthRange(subMonths(now, CHART_COUNT.month - 1).valueOf());
        return [from, monthRange(now)[1]];
      }
    }
  });
  private chartBars = computed(() => {
    const [from, to] = this.chartRange();
    return chartBarsNow(this.store.allTasks(), this.granularity(), from, to, this.now());
  });
  private chartTotal = computed<DurationFn>(() => {
    const tasks = this.store.allTasks();
    const [from, to] = this.chartRange();
    return (now) => trackedDuration(tasks, from, to, now);
  });
  private rangeText = computed(() => {
    const [from, to] = this.chartRange();
    return `${format(from, 'MMM d, yyyy')} – ${format(subDays(to, 1).valueOf(), 'MMM d, yyyy')}`;
  });

  /** The day the task list shows: today until a daily chart bar is picked */
  private listedDay = computed<Milliseconds>(() => this.pickedDay() ?? startOfDay(this.now()).valueOf());
  /** The tasks tracked on the listed day, longest first, each with a live duration */
  private dayTasks = computed(() => {
    const [from, to] = dayRange(this.listedDay());
    const now = this.now();
    return trackedPerTask(this.store.allTasks(), from, to, now).map((entry) => ({
      ...entry,
      durationFn: ((task) => (tick: Milliseconds) => trackedDuration([task], from, to, tick))(entry.task),
    }));
  });
  private dayLabel = computed(() => {
    const day = this.listedDay();
    return day === startOfDay(this.now()).valueOf() ? 'Today' : format(day, 'EEEE, MMM d');
  });

  constructor() {
    interval(TICK_MS)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.now.set(Date.now()));
  }

  private formatDuration = formatDurationShort;

  /** Picks the day of a daily chart bar for the task list; other granularities have no single day */
  private pickDay(bar: Bar): void {
    if (this.granularity() !== 'day') return;
    this.pickedDay.set(bar.start);
  }

  /** Goes back to today after a chart bar was picked */
  private showToday(): void {
    this.pickedDay.set(undefined);
  }

  private bestDay(period: 'week' | 'month'): string | undefined {
    const now = this.now();
    const [from, to] = period === 'week' ? weekRange(now) : monthRange(now);
    const best = busiestBar(chartBarsNow(this.store.allTasks(), 'day', from, to, now));
    if (!best || !best.duration) return undefined;
    const label = format(best.start, period === 'week' ? 'EEEE' : 'MMM d');
    return `${label} · ${formatDurationShort(best.duration)}`;
  }
}
