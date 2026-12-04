import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Icon } from '../icon/icon';
import { Card } from '../card/card';
import { Tag } from '../tag/tag';
import { PlatformState, saveBlob } from '../../services/platform/platform';
import { DeliveryReceiptService } from '../../services/deliveries/deliveries';
import { pollWhileVisible } from '../../services/live-refresh/live-refresh';
import { ApiErrorBody, ApiIncomingDelivery } from '../../interfaces/api';

/* ============================================================
   Réception d'approvisionnement entrant (officine, hôpital, PRA) :
   livraisons attendues, confirmation de réception (stock crédité)
   et bordereau de livraison PDF.
   ============================================================ */
@Component({
  selector: 'pf-incoming-deliveries',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Card, Tag, DatePipe],
  templateUrl: './incoming-deliveries.html',
  styleUrl: './incoming-deliveries.css',
})
export class IncomingDeliveries {
  private readonly deliveries = inject(DeliveryReceiptService);
  private readonly platform = inject(PlatformState);

  /** Émis après une réception confirmée : le parent recharge son stock. */
  readonly received = output<void>();

  readonly rows = signal<ApiIncomingDelivery[]>([]);
  readonly loading = signal(true);
  /** Livraisons non lues : « Réessayer » au lieu de « aucune livraison attendue ». */
  readonly loadError = signal(false);
  readonly busy = signal<number | null>(null);

  readonly expected = computed(() => this.rows().filter(r => r.status !== 'delivered'));
  readonly done = computed(() => this.rows().filter(r => r.status === 'delivered'));

  constructor() {
    this.reload();
    // Livraison planifiée ou mise en route par le fournisseur : visible sans « Actualiser ».
    pollWhileVisible(() => this.poll());
  }

  /** Relecture silencieuse : pas d'écran de chargement, un échec passager garde la liste. */
  private poll(): void {
    if (this.loading() || this.busy() !== null || this.polling) return;
    this.polling = true;
    this.deliveries.incoming().subscribe({
      next: r => { this.rows.set(r); this.loadError.set(false); this.polling = false; },
      error: () => { this.polling = false; },
    });
  }
  private polling = false;

  reload(): void {
    this.loading.set(true);
    this.loadError.set(false);
    this.deliveries.incoming().subscribe({
      next: r => { this.rows.set(r); this.loading.set(false); },
      error: () => { this.loading.set(false); this.loadError.set(true); },
    });
  }

  receive(d: ApiIncomingDelivery): void {
    this.busy.set(d.id);
    this.deliveries.receive(d.id).subscribe({
      next: r => { this.busy.set(null); this.platform.notify(r.message, 'ok'); this.reload(); this.received.emit(); },
      error: (e: HttpErrorResponse) => { this.busy.set(null); this.platform.notify((e.error as ApiErrorBody | null)?.message ?? 'Échec de la confirmation', 'alert'); },
    });
  }

  slip(d: ApiIncomingDelivery): void {
    this.deliveries.slip(d.id).subscribe({
      next: blob => saveBlob(blob, `${d.slip_number ?? 'bordereau-' + d.id}.pdf`),
      error: () => this.platform.notify('Bordereau indisponible', 'alert'),
    });
  }

  statusLabel(s: string): string { return s === 'in_transit' ? 'En transit' : s === 'planned' ? 'Planifiée' : 'Reçue'; }
  /** Planifiée et date dépassée : le fournisseur n'est pas parti (même règle que côté distributeur). */
  isLate(d: { status: string; delivery_date?: string | null }): boolean {
    const t = new Date(); const today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    return d.status === 'planned' && !!d.delivery_date && d.delivery_date.slice(0, 10) < today;
  }
  /** Planifiée bleu, en transit teal (à confirmer à l'arrivée), reçue vert. */
  statusTag(s: string): string { return s === 'in_transit' ? 'teal' : s === 'planned' ? 'blue' : 'ok'; }
  /** Teinte de catégorie du fournisseur : PNA / PRA (public) rose, distributeur privé violet (= couleur carte). */
  kindTone(t: string | null): string { return t === 'pna' || t === 'pra' ? 'rose' : 'violet'; }
  supplierKind(t: string | null): string { return t === 'pna' ? 'PNA' : t === 'pra' ? 'PRA' : 'Distributeur'; }
}
