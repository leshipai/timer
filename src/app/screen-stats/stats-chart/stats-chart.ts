import { Component, computed, input, output } from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';
import { Bar, BarSize } from '@app/domain/chart';
import { formatDurationShort } from '@app/domain/date-time';
import { format } from 'date-fns/format';

/** At most this many labels under the bars */
const MAX_LABELS = 6;

type ChartGranularity = Exclude<BarSize, 'hour'>;

@Component({
  selector: 'stats-chart',
  templateUrl: './stats-chart.html',
  styleUrls: ['./stats-chart.scss'],
  imports: [MatTooltip],
})
export class StatsChartComponent {
  public readonly bars = input.required<readonly Bar[]>();
  public readonly granularity = input<ChartGranularity>('day');
  /** A picked bar; the stats screen lists the tasks of the picked day, so only the daily chart picks */
  public readonly barClick = output<Bar>();

  private readonly max = computed(() => Math.max(0, ...this.bars().map((bar) => bar.duration)));
  private readonly hasData = computed(() => this.bars().some((bar) => bar.duration > 0));
  /** Every n-th bar gets a label, so they do not collide */
  private readonly labelStep = computed(() => Math.max(1, Math.ceil(this.bars().length / MAX_LABELS)));
  private readonly ariaLabel = computed(() => `Hours tracked per ${this.granularity()}`);

  private heightPct(bar: Bar): number {
    const max = this.max();
    if (!bar.duration || !max) return 0;
    // A bar with any time is visible even when it is short
    return Math.max((bar.duration / max) * 100, 2);
  }

  private showLabel(index: number): boolean {
    return index % this.labelStep() === 0;
  }

  private tooltip(bar: Bar): string {
    return `${this.longLabel(bar)}: ${bar.duration ? formatDurationShort(bar.duration) : 'nothing tracked'}`;
  }

  private longLabel(bar: Bar): string {
    const granularity = this.granularity();
    if (granularity === 'day') return format(bar.start, 'EEE, MMM d');
    if (granularity === 'week') return `Week of ${format(bar.start, 'MMM d')}`;
    return format(bar.start, 'MMMM yyyy');
  }

  private shortLabel(bar: Bar): string {
    return this.granularity() === 'month' ? format(bar.start, 'MMM') : format(bar.start, 'M/d');
  }
}
