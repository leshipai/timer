import { Component, inject, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatDialogActions, MatDialogClose, MatDialogContent, MatDialogTitle } from '@angular/material/dialog';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSlideToggle, MatSlideToggleChange } from '@angular/material/slide-toggle';
import { BreakTimer, formatCountdown } from '@app/providers/break-timer';
import { AppStore } from '@app/providers/state';

@Component({
  selector: 'dialog-settings',
  templateUrl: './dialog-settings.html',
  styleUrls: ['./dialog-settings.scss'],
  imports: [
    MatDialogTitle,
    MatDialogContent,
    MatDialogActions,
    MatDialogClose,
    MatButton,
    MatFormField,
    MatLabel,
    MatInput,
    MatSlideToggle,
  ],
})
export default class DialogSettingsComponent {
  private store = inject(AppStore);
  private breakTimer = inject(BreakTimer);

  private settings = this.store.settings;
  private formatCountdown = formatCountdown;
  private permission = signal<NotificationPermission | 'unsupported'>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );

  private setEnabled({ checked }: MatSlideToggleChange): void {
    this.store.updateBreakTimerSettings({ enabled: checked });
    // Nothing to count down with the timer off
    if (!checked) this.breakTimer.skipBreak();
    // The toggle click is the user gesture browsers need to show the notification prompt
    else void this.requestNotifications();
  }

  private setAutoStop({ checked }: MatSlideToggleChange): void {
    this.store.updateBreakTimerSettings({ autoStop: checked });
  }

  private setMinutes(event: Event, field: 'workIntervalMinutes' | 'breakMinutes'): void {
    const minutes = Math.round(Number((event.target as HTMLInputElement).value));
    if (Number.isFinite(minutes)) this.store.updateBreakTimerSettings({ [field]: minutes });
  }

  private async requestNotifications(): Promise<void> {
    this.permission.set(await this.breakTimer.requestNotifications());
  }
}
