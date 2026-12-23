import { DragDropModule } from '@angular/cdk/drag-drop';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import {
  Component,
  DestroyRef,
  Injector,
  TrackByFunction,
  afterNextRender,
  computed,
  debounced,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { MatButton, MatFabButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatListItem, MatListItemIcon, MatListItemMeta, MatListItemTitle, MatNavList } from '@angular/material/list';
import { MatToolbar } from '@angular/material/toolbar';
import { MatTooltip } from '@angular/material/tooltip';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ButtonTaskActionsComponent } from '@app/button-task-actions/button-task-actions';
import { DurationComponent } from '@app/directives/duration';
import { ToolbarWidthSyncDirective } from '@app/directives/toolbar-width-sync';
import { ChartModel, chartDays, taskColor } from '@app/domain/chart';
import { DurationFn, formatDurationShort } from '@app/domain/date-time';
import { KEYS_ADD, KEYS_NEXT, KEYS_PREV, KEYS_SEARCH, hotkey } from '@app/domain/hotkeys';
import { decodeFilterMatrixParams, decodeTaskState } from '@app/domain/router';
import {
  NameMatches,
  SessionDragEvent,
  Task,
  TaskId,
  TaskState,
  filterTasks,
  isTaskRunning,
  rootTaskId,
  taskDuration,
  tasksDuration,
} from '@app/domain/task';
import { MapPipe } from '@app/pipes/map';
import { TaskStatePipe } from '@app/pipes/task-state';
import { TaskStateIconPipe } from '@app/pipes/task-state-icon';
import { DialogLinkDirective, RoutedDialogs } from '@app/providers/routed-dialogs';
import { AppStore } from '@app/providers/state';
import { TaskNameSearch } from '@app/providers/task-name-search';
import type ScreenTaskComponent from '@app/screen-task/screen-task';
import { TypeSafeCdkVirtualForDirective } from '@app/screen-task/type-safe-virtual-for';
import { deepEquals } from '@app/utils/assert';
import { Hotkey, HotkeysService } from 'angular2-hotkeys';
import { format } from 'date-fns/format';
import { CheckViewportSizeWhenValueChangesDirective } from './checkViewportSizeWhenValueChanges';
import { EmptyStateComponent } from './empty-state/empty-state';
import { ScrollToIndexDirective } from './scrollToIndex';
import { TasksFilterComponent } from './tasks-filter/tasks-filter';
import { HoveredBar } from './tasks-filter/timeline-chart-uplot';

const SEARCH_DEBOUNCE_MS = 100;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** A row of the list: a subtask follows its indented parent, and a parent's duration includes its subtasks */
type TaskRow = {
  task: Task;
  depth: 0 | 1;
  /** What the row shows: the task's own time, plus the subtasks in the list for a parent */
  duration: DurationFn;
  /** Whether the row has subtasks in the list to collapse */
  hasChildren: boolean;
  collapsed: boolean;
};

@Component({
  selector: 'screen-tasks',
  templateUrl: './screen-tasks.html',
  styleUrls: ['./screen-tasks.scss'],
  imports: [
    EmptyStateComponent,
    TasksFilterComponent,
    TaskStatePipe,
    TaskStateIconPipe,
    DialogLinkDirective,
    RouterLink,
    RouterOutlet,
    RouterLinkActive,
    ScrollingModule,
    MatToolbar,
    MatIcon,
    MatButton,
    MatIconButton,
    MatFabButton,
    MatNavList,
    MatListItemIcon,
    MatListItemTitle,
    MatListItemMeta,
    MatListItem,
    MatTooltip,
    ButtonTaskActionsComponent,
    MapPipe,
    DragDropModule,
    CheckViewportSizeWhenValueChangesDirective,
    ScrollToIndexDirective,
    TypeSafeCdkVirtualForDirective,
    DurationComponent,
    ToolbarWidthSyncDirective,
  ],
})
export default class ScreenTasksComponent {
  private store = inject(AppStore);
  private nameSearch = inject(TaskNameSearch);
  private keys = inject(HotkeysService);
  private router = inject(Router);
  private routedDialogs = inject(RoutedDialogs);
  private destroyRef = inject(DestroyRef);
  public viewport = viewChild(CdkVirtualScrollViewport);
  private injector = inject(Injector);

  // Route inputs
  public readonly state = input(undefined, { transform: decodeTaskState });
  public readonly search = input<string>();
  public readonly from = input<string>();
  public readonly to = input<string>();
  public readonly durationSort = input<string>();

  // Derived from route inputs
  private decodedFilterParams = computed(() =>
    decodeFilterMatrixParams({
      search: this.search(),
      from: this.from(),
      to: this.to(),
      durationSort: this.durationSort(),
    }),
  );
  // The list follows the search 100 ms after the last keystroke: the form and the URL stay immediate, since the filter panel
  // reads decodedFilterParams. The first character and a cleared search apply at once.
  private listSearch = debounced(
    () => this.decodedFilterParams().search,
    (value, last) => (!value || last.status === 'error' || !last.value ? undefined : sleep(SEARCH_DEBOUNCE_MS)),
  );
  // The name search is not part of these: `nameMatches` carries it
  private taskFilterParams = computed(
    () => {
      const { search, ...filter } = this.decodedFilterParams();
      return { ...filter, state: this.state() };
    },
    { equal: deepEquals },
  );
  // Until the first result arrives, a search from the URL shows every task. After that the list keeps the last result
  // until the next one arrives, so it never flashes
  private nameMatches = signal<NameMatches | undefined>(undefined);
  private currentTasks = computed(() =>
    filterTasks(this.taskFilterParams(), this.store.allTasks(), this.nameMatches()),
  );
  // The list follows `currentTasks` one frame later. The count and the chart update in the first frame, and the list swap,
  // the most expensive part with thousands of tasks, in the next one. The first value applies at once.
  private listedTasks = debounced(() => this.currentTasks(), nextFrame);
  private listTasks = computed(() => this.listedTasks.value() ?? []);
  /** The parents whose subtasks the user folded away: in memory, so a reload shows the list whole again */
  private collapsed = signal<Set<TaskId>>(new Set());
  // The rows of the list: a subtask follows its parent, indented, when the parent is in the list too — a subtask the
  // filter left without its parent stands alone as a root row, so no task ever disappears from the list
  private listRows = computed<TaskRow[]>(() => {
    const matched = this.listTasks();
    const collapsed = this.collapsed();
    const matchedIds = new Set(matched.map((task) => task.id));
    const tasksById = this.store.tasks();
    const underParent = (task: Task): boolean =>
      !!task.parentId && matchedIds.has(task.parentId) && !tasksById[task.parentId]?.parentId;
    const subtasks = new Map<TaskId, Task[]>();
    for (const task of matched) {
      if (!underParent(task)) continue;
      const group = subtasks.get(task.parentId!);
      if (group) group.push(task);
      else subtasks.set(task.parentId!, [task]);
    }
    const rows: TaskRow[] = [];
    for (const task of matched) {
      if (underParent(task)) continue;
      const children = subtasks.get(task.id);
      rows.push({
        task,
        depth: 0,
        duration: tasksDuration([task, ...(children ?? [])]),
        hasChildren: !!children?.length,
        collapsed: collapsed.has(task.id),
      });
      if (children && !collapsed.has(task.id)) {
        for (const child of children) {
          rows.push({ task: child, depth: 1, duration: taskDuration(child), hasChildren: false, collapsed: false });
        }
      }
    }
    return rows;
  });
  private chartDays = computed(() => chartDays(this.store.allTasks()));
  private chartModel = computed(
    (): ChartModel => ({
      days: this.chartDays(),
      allTasks: this.store.allTasks(),
      current: new Set(this.currentTasks().map((task) => task.id)),
    }),
  );
  private filterRange = computed(
    () => [this.decodedFilterParams().from ?? null, this.decodedFilterParams().to ?? null] as const,
  );

  private filterPresent = computed(() => !!Object.keys(this.decodedFilterParams()).length);
  private filterToggles = signal<boolean | undefined>(undefined);
  private searchOpened = computed(() => {
    const filterPresent = this.filterPresent();
    const filterToggles = this.filterToggles();
    return filterToggles !== undefined ? filterToggles : filterPresent;
  });
  private hoveredBar = signal<HoveredBar | null>(null);
  /** While the pointer is on a chart bar: each task of that bar, with its time there, such as "30m on 11/17" */
  private chartHints = computed(() => {
    const hovered = this.searchOpened() ? this.hoveredBar() : null;
    if (!hovered) return null;
    const when =
      hovered.size === 'hour' ? `at ${format(hovered.bar.start, 'HH:mm')}` : `on ${format(hovered.bar.start, 'M/d')}`;
    return new Map([...hovered.bar.tasks].map(([id, duration]) => [id, `${formatDurationShort(duration)} ${when}`]));
  });

  // The currently open task detail component, set by the <router-outlet> activate/deactivate events
  private readonly openTask = signal<ScreenTaskComponent | undefined>(undefined);

  // For scrollToIndex in the template — index of the currently open task among the rows on screen
  private currentTaskIndex = computed(() => {
    const taskId = this.openTask()?.taskId();
    return taskId ? this.listRows().findIndex((row) => row.task.id === taskId) : -1;
  });

  private isCurrentTaskOpened = computed(() => !!this.openTask());
  /** The list item with keyboard focus on it or inside it, such as on its actions button */
  private focusedTaskId = signal<TaskId | undefined>(undefined);
  /** The list item under the pointer */
  private pointedTaskId = signal<TaskId | undefined>(undefined);
  /** The task the chart shows in its colour, with every other task in grey: the pointed one, else the focused one, else the open one */
  private chartHighlightedTask = computed(
    () => this.pointedTaskId() ?? this.focusedTaskId() ?? this.openTask()?.taskId(),
  );

  constructor() {
    // When a search opens, the workers get the names, so the first keystroke does not wait for them
    effect(() => {
      if (this.searchOpened()) this.nameSearch.prepare(this.store.allTasks()).catch((error) => console.error(error));
    });
    effect((onCleanup) => {
      const text = (this.listSearch.value() ?? '').trim();
      const tasks = this.store.allTasks();
      if (!text) return void this.nameMatches.set(undefined);
      let current = true;
      onCleanup(() => (current = false));
      this.nameSearch.search(text, tasks).then(
        (ids) => current && this.nameMatches.set(ids),
        (error) => console.error(error),
      );
    });
    afterNextRender(() => {
      this.keys.add(this.hotkeys);
    });
    this.destroyRef.onDestroy(() => {
      this.keys.remove(this.hotkeys);
    });
    // Scroll to top when tasks change
    effect(() => {
      this.listTasks();
      afterNextRender(
        {
          read: () => {
            this.viewport()?.scrollToIndex(0);
          },
        },
        {
          injector: this.injector,
        },
      );
    });
    // Opening a subtask expands its parent, so its row is on screen — also right after "Add subtask" creates one
    effect(() => {
      const taskId = this.openTask()?.taskId();
      const parentId = taskId ? this.store.tasks()[taskId]?.parentId : undefined;
      if (!parentId) return;
      this.collapsed.update((set) => {
        if (!set.has(parentId)) return set;
        const next = new Set(set);
        next.delete(parentId);
        return next;
      });
    });
  }

  private tasksDuration = tasksDuration;
  private taskState = TaskState;
  private isTaskRunning = isTaskRunning;
  private rowTaskId: TrackByFunction<TaskRow> = (_, row) => row.task.id;
  /** The chart colour of the task behind the id: a subtask keeps its parent's, so they read as one effort */
  private rowColor = (taskId: TaskId): string => taskColor(rootTaskId(this.store.tasks(), taskId));

  private toggleChildren(taskId: TaskId): void {
    this.collapsed.update((set) => {
      const next = new Set(set);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  private hotkeys = [
    hotkey(KEYS_ADD, 'Add task', () => this.routedDialogs.navigate(['tasks', 'create'])),
    hotkey([...KEYS_NEXT, ...KEYS_PREV], 'Next/prev task', (e) => {
      const state = this.state();
      const tasks = this.currentTasks();
      const currentIndex = tasks.findIndex((t) => t.id === this.openTask()?.taskId());
      const len = tasks.length;
      const delta = KEYS_NEXT.includes(e.key) ? 1 : KEYS_PREV.includes(e.key) ? -1 : 0;
      // Wrap around the list; with no task open, next opens the first and prev the last
      const from = currentIndex < 0 ? (delta > 0 ? -1 : 0) : currentIndex;
      const nextTaskId = delta && len ? tasks[(from + delta + len) % len]?.id : null;
      if (state && nextTaskId) this.router.navigate([state, nextTaskId], { queryParamsHandling: 'merge' });
    }),
    new Hotkey(
      KEYS_SEARCH,
      (e) => {
        e.preventDefault();
        this.toggleFilter();
        return true;
      },
      ['INPUT'],
      'Toggle search',
    ),
  ];

  private toggleFilter(opened?: boolean) {
    this.filterToggles.update(() => opened ?? !this.searchOpened());
  }
  private onDrop(
    {
      item: {
        data: [session, fromTaskid],
      },
    }: SessionDragEvent,
    item: Task,
  ) {
    if (session && fromTaskid) this.store.moveSessionToTask(fromTaskid, item.id, session);
  }
}
