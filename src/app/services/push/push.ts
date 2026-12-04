import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiPushPublicKey } from '../../interfaces/api';

/**
 * État des notifications push sur cet appareil :
 * - `unsupported` : navigateur sans Web Push (rien n'est affiché) ;
 * - `unavailable` : serveur sans clés VAPID (404 sur /push/public-key) — rien n'est affiché ;
 * - `install` : iPhone / iPad dans Safari — il faut d'abord ajouter l'appli à l'écran d'accueil ;
 * - `denied` : refusées dans les réglages du navigateur ;
 * - `off` / `on` : désactivées / activées pour le compte connecté.
 */
export type PushState = 'loading' | 'unsupported' | 'unavailable' | 'install' | 'denied' | 'off' | 'on';

/** Compte pour lequel l'abonnement du navigateur a été créé (PC d'officine partagé). */
const OWNER_KEY = 'nova-push-user';
const SW_URL = '/push-sw.js';

/**
 * Notifications push web : enregistre le service worker, demande l'autorisation
 * (seulement sur un clic), abonne l'appareil et le déclare au serveur.
 * Le serveur choisit ce qui part en push (PushPolicy côté Laravel).
 */
@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiUrl;

  readonly state = signal<PushState>('loading');
  /** Opération en cours (bouton désactivé). */
  readonly busy = signal(false);
  /** Le réglage a un sens sur cet appareil : sinon l'interface n'en parle pas. */
  readonly visible = computed(() => !['loading', 'unsupported', 'unavailable'].includes(this.state()));

  /** Endpoint de l'abonnement de cet appareil (envoyé à /logout, sans attendre le navigateur). */
  private endpoint: string | null = null;
  private publicKey: string | null = null;
  private userId: number | null = null;
  private initFor: number | null = null;

  /** Au chargement de l'espace connecté. Ne demande jamais l'autorisation. */
  async init(userId: number | null | undefined): Promise<void> {
    if (!userId || this.initFor === userId) return;
    this.initFor = userId;
    this.userId = userId;
    this.state.set('loading');

    if (!this.supported()) { this.state.set(this.isAppleMobile() && !this.isStandalone() ? 'install' : 'unsupported'); return; }
    try {
      this.publicKey = (await firstValueFrom(this.http.get<ApiPushPublicKey>(`${this.base}/push/public-key`))).public_key;
    } catch {
      // 404 = serveur sans clés VAPID ; réseau = on réessaiera au prochain chargement.
      this.state.set('unavailable');
      return;
    }
    if (Notification.permission === 'denied') { this.state.set('denied'); return; }

    try {
      const registration = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
      const existing = await registration.pushManager.getSubscription();
      if (!existing) { this.state.set('off'); return; }
      if (this.owner() !== userId) {
        // Abonnement laissé par un autre compte (session expirée sans déconnexion) : on le retire.
        await existing.unsubscribe().catch(() => false);
        this.setOwner(null);
        this.state.set('off');
        return;
      }
      // Re-déclare l'abonnement (clés éventuellement renouvelées par le navigateur).
      await firstValueFrom(this.http.post(`${this.base}/push/subscriptions`, existing.toJSON()));
      this.endpoint = existing.endpoint;
      this.state.set('on');
    } catch {
      this.state.set('off');
    }
  }

  /** Clic « Activer » : demande l'autorisation puis abonne l'appareil. Renvoie un message d'erreur ou null. */
  async enable(): Promise<string | null> {
    if (!this.publicKey || !this.userId || this.busy()) return 'Notifications indisponibles pour le moment.';
    this.busy.set(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        this.state.set(permission === 'denied' ? 'denied' : 'off');
        return permission === 'denied' ? 'Notifications bloquées : autorisez-les dans les réglages du navigateur.' : null;
      }
      const registration = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(this.publicKey),
      });
      await firstValueFrom(this.http.post(`${this.base}/push/subscriptions`, subscription.toJSON()));
      this.setOwner(this.userId);
      this.endpoint = subscription.endpoint;
      this.state.set('on');
      return null;
    } catch (e) {
      this.state.set(Notification.permission === 'denied' ? 'denied' : 'off');
      return e instanceof HttpErrorResponse
        ? 'Activation non enregistrée — vérifiez la connexion et réessayez.'
        : 'Ce navigateur n\'a pas pu activer les notifications.';
    } finally {
      this.busy.set(false);
    }
  }

  /** Clic « Désactiver » : retire l'appareil côté serveur et dans le navigateur. */
  async disable(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const endpoint = await this.release();
      if (endpoint) await firstValueFrom(this.http.delete(`${this.base}/push/subscriptions`, { body: { endpoint } })).catch(() => null);
      this.state.set('off');
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Déconnexion : renvoie tout de suite l'endpoint de l'appareil (que /logout supprime côté serveur)
   * et désabonne le navigateur en arrière-plan — le compte suivant devra réactiver lui-même.
   */
  releaseForLogout(): string | null {
    const endpoint = this.endpoint;
    void this.release();
    return endpoint;
  }

  /** Désabonne le navigateur ; renvoie l'endpoint retiré. Ne lève jamais, une seconde au plus. */
  async release(): Promise<string | null> {
    this.initFor = null;
    this.endpoint = null;
    this.setOwner(null);
    if (!this.supported()) return null;
    const work = (async () => {
      const registration = await navigator.serviceWorker.getRegistration(SW_URL);
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) return null;
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe().catch(() => false);
      return endpoint;
    })().catch(() => null);
    const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), 1000));
    const endpoint = await Promise.race([work, timeout]);
    if (this.state() === 'on') this.state.set('off');
    return endpoint;
  }

  private supported(): boolean {
    return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }

  /** iPhone / iPad (iPadOS se présente comme un Mac tactile). */
  private isAppleMobile(): boolean {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  private isStandalone(): boolean {
    return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  }

  private owner(): number | null {
    try { const v = Number(localStorage.getItem(OWNER_KEY)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
  }

  private setOwner(id: number | null): void {
    try { if (id) localStorage.setItem(OWNER_KEY, String(id)); else localStorage.removeItem(OWNER_KEY); } catch { /* navigation privée */ }
  }
}

/** Clé VAPID (base64url) → octets attendus par pushManager.subscribe. */
export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
