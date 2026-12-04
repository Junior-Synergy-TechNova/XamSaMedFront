/*
 * XamSaMed — service worker des notifications push.
 *
 * Volontairement minimal : il ne met RIEN en cache (pas de risque de servir une
 * ancienne version du site après un déploiement Vercel). Il ne fait que :
 *  - afficher le push reçu du serveur (titre, texte, rubrique à ouvrir) ;
 *  - au clic, ramener l'onglet XamSaMed déjà ouvert sur la bonne rubrique,
 *    ou en ouvrir un.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }

  const title = data.title || 'XamSaMed';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    tag: data.tag || undefined,
    // Même rubrique : le nouveau push remplace l'ancien mais fait quand même sonner.
    renotify: !!data.tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    lang: 'fr',
    data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/app' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url || '/app', self.location.origin).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Un onglet XamSaMed déjà ouvert : on le ramène au premier plan sur la rubrique visée.
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      try {
        const focused = await client.focus();
        // Déjà dans l'espace connecté : l'application change de rubrique sans recharger la page.
        if (new URL(focused.url).pathname.startsWith('/app')) focused.postMessage({ type: 'xamsamed-open', url });
        else if ('navigate' in focused) await focused.navigate(url);
        return;
      } catch { /* onglet non pilotable : on en ouvre un autre */ }
    }
    await self.clients.openWindow(url);
  })());
});
