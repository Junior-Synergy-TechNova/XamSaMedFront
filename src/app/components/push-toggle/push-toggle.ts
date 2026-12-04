import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { PushService } from '../../services/push/push';
import { PlatformState } from '../../services/platform/platform';

/* ============================================================
   Réglage « Notifications sur cet appareil » (push web) :
   menu du compte (variant menu) et feuille « Plus » (variant sheet).
   Invisible si le navigateur ou le serveur ne gèrent pas le push.
   ============================================================ */
@Component({
  selector: 'pf-push-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  templateUrl: './push-toggle.html',
  styleUrl: './push-toggle.css',
})
export class PushToggle {
  protected readonly push = inject(PushService);
  private readonly platform = inject(PlatformState);

  readonly variant = input<'menu' | 'sheet'>('menu');

  async toggle(): Promise<void> {
    if (this.push.state() === 'on') {
      await this.push.disable();
      this.platform.notify('Notifications désactivées sur cet appareil', 'info');
      return;
    }
    const error = await this.push.enable();
    if (error) this.platform.notify(error, 'alert');
    else if (this.push.state() === 'on') this.platform.notify('Notifications activées : vous serez prévenu même appli fermée', 'ok');
  }
}
