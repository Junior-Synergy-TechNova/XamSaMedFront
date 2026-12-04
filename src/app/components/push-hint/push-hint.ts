import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Icon } from '../icon/icon';
import { PushService } from '../../services/push/push';
import { PlatformState } from '../../services/platform/platform';

/* ============================================================
   Suggestion contextuelle d'activer les notifications push, au
   moment où elles servent (alertes groupées du pharmacien,
   recherche groupée du patient). Jamais à la connexion.
   Masquable définitivement (par contexte, sur cet appareil).
   ============================================================ */
@Component({
  selector: 'pf-push-hint',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  templateUrl: './push-hint.html',
  styleUrl: './push-hint.css',
})
export class PushHint {
  protected readonly push = inject(PushService);
  private readonly platform = inject(PlatformState);

  /** Clé de masquage (ex. `pharma-grouped`). */
  readonly context = input.required<string>();
  /** Ce que l'activation apporte ici, en une phrase. */
  readonly text = input.required<string>();

  private readonly dismissedNow = signal(false);
  readonly show = computed(() => {
    const state = this.push.state();
    return (state === 'off' || state === 'install') && !this.dismissedNow() && !this.dismissed(this.context());
  });

  async enable(): Promise<void> {
    const error = await this.push.enable();
    if (error) this.platform.notify(error, 'alert');
    else if (this.push.state() === 'on') this.platform.notify('Notifications activées : vous serez prévenu même appli fermée', 'ok');
  }

  dismiss(): void {
    this.dismissedNow.set(true);
    try { localStorage.setItem(this.key(this.context()), 'off'); } catch { /* navigation privée */ }
  }

  private dismissed(context: string): boolean {
    try { return localStorage.getItem(this.key(context)) === 'off'; } catch { return false; }
  }
  private key(context: string): string { return `nova-push-hint-${context}`; }
}
