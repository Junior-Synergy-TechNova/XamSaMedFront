import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth';
import { PushService, urlBase64ToUint8Array } from './push';

const api = environment.apiUrl;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** Abonnement simulé du navigateur. */
function fakeSubscription(endpoint: string) {
  return {
    endpoint,
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
  };
}

describe('PushService', () => {
  let http: HttpTestingController;
  let existing: ReturnType<typeof fakeSubscription> | null;
  let subscribe: ReturnType<typeof vi.fn>;
  let permission: NotificationPermission;
  let requestPermission: ReturnType<typeof vi.fn>;

  /** Navigateur avec Web Push : service worker, PushManager, Notification. */
  function installBrowserPush(): void {
    const registration = {
      pushManager: {
        getSubscription: vi.fn(async () => existing),
        subscribe,
      },
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: vi.fn(async () => registration),
        getRegistration: vi.fn(async () => registration),
        ready: Promise.resolve(registration),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    (window as unknown as { PushManager: unknown }).PushManager = class {};
    (window as unknown as { Notification: unknown }).Notification = {
      get permission() { return permission; },
      requestPermission,
    };
  }

  beforeEach(() => {
    localStorage.clear();
    existing = null;
    permission = 'default';
    subscribe = vi.fn(async () => fakeSubscription('https://push.example.com/new'));
    requestPermission = vi.fn(async () => { permission = 'granted'; return permission; });
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
    delete (window as unknown as { PushManager?: unknown }).PushManager;
    delete (window as unknown as { Notification?: unknown }).Notification;
  });

  it('convertit la clé VAPID base64url en octets', () => {
    expect([...urlBase64ToUint8Array('AQID_-8')]).toEqual([1, 2, 3, 255, 239]);
  });

  it('navigateur sans Web Push : rien à proposer, aucun appel', async () => {
    const push = TestBed.inject(PushService);
    await push.init(7);
    expect(push.state()).toBe('unsupported');
    expect(push.visible()).toBe(false);
  });

  it('serveur sans clés VAPID (404) : réglage masqué', async () => {
    installBrowserPush();
    const push = TestBed.inject(PushService);
    const done = push.init(7);
    http.expectOne(`${api}/push/public-key`).flush({ code: 'push_disabled' }, { status: 404, statusText: 'Not Found' });
    await done;
    expect(push.state()).toBe('unavailable');
    expect(push.visible()).toBe(false);
  });

  it('abonnement laissé par un autre compte : retiré du navigateur, rien n\'est déclaré au serveur', async () => {
    installBrowserPush();
    permission = 'granted';
    existing = fakeSubscription('https://push.example.com/old');
    localStorage.setItem('nova-push-user', '3');
    const push = TestBed.inject(PushService);
    const done = push.init(7);
    http.expectOne(`${api}/push/public-key`).flush({ public_key: 'AQID' });
    await done;
    expect(existing.unsubscribe).toHaveBeenCalled();
    expect(push.state()).toBe('off');
  });

  it('« Activer » : autorisation au clic seulement, abonnement déclaré, puis la déconnexion envoie l\'endpoint', async () => {
    installBrowserPush();
    const push = TestBed.inject(PushService);
    const ready = push.init(7);
    http.expectOne(`${api}/push/public-key`).flush({ public_key: 'AQID' });
    await ready;
    // Le chargement ne demande jamais l'autorisation : seulement le clic.
    expect(push.state()).toBe('off');
    expect(requestPermission).not.toHaveBeenCalled();

    const enabled = push.enable();
    let req = http.match(`${api}/push/subscriptions`);
    for (let i = 0; i < 10 && req.length === 0; i++) { await tick(); req = http.match(`${api}/push/subscriptions`); }
    expect(req.length).toBe(1);
    expect(req[0].request.method).toBe('POST');
    expect(req[0].request.body).toEqual({ endpoint: 'https://push.example.com/new', keys: { p256dh: 'p', auth: 'a' } });
    req[0].flush({ id: 1 }, { status: 201, statusText: 'Created' });
    expect(await enabled).toBeNull();
    expect(requestPermission).toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(push.state()).toBe('on');
    expect(localStorage.getItem('nova-push-user')).toBe('7');

    // Déconnexion : /logout reçoit l'endpoint de l'appareil, tout de suite.
    TestBed.inject(AuthService).logout().subscribe();
    const logout = http.expectOne(`${api}/logout`);
    expect(logout.request.body).toEqual({ push_endpoint: 'https://push.example.com/new' });
    logout.flush({});
    await tick();
    expect(localStorage.getItem('nova-push-user')).toBeNull();
  });

  it('autorisation refusée : état « bloquées », aucun abonnement', async () => {
    requestPermission = vi.fn(async () => { permission = 'denied'; return permission; });
    installBrowserPush();
    const push = TestBed.inject(PushService);
    const ready = push.init(7);
    http.expectOne(`${api}/push/public-key`).flush({ public_key: 'AQID' });
    await ready;

    const message = await push.enable();
    expect(message).toContain('bloquées');
    expect(push.state()).toBe('denied');
    expect(subscribe).not.toHaveBeenCalled();
  });
});
