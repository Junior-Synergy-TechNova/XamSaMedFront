import { DestroyRef, inject } from '@angular/core';

/** Délai entre deux relectures automatiques des listes qui reçoivent du travail (demandes, réponses…). */
export const LIVE_REFRESH_MS = 30_000;
/** Au retour sur l'onglet, relecture immédiate seulement si la dernière date d'au moins ce délai (aller-retour rapide = rien). */
export const RETURN_MIN_GAP_MS = 5_000;

/**
 * Relit en arrière-plan ce qui peut changer côté serveur sans action de
 * l'utilisateur (une alerte groupée qui arrive, une pharmacie qui répond),
 * pour ne plus dépendre du bouton « Actualiser ».
 *
 * - Rien n'est lu quand l'onglet du navigateur est caché (autre onglet, fenêtre
 *   réduite, téléphone verrouillé) : pas d'appels pour rien.
 * - Au retour sur l'onglet, relecture immédiate (si la dernière date de plus de
 *   `RETURN_MIN_GAP_MS`), puis le rythme normal reprend depuis ce moment.
 * - Arrêt automatique à la destruction du composant appelant.
 *
 * À appeler dans un contexte d'injection (constructeur). `run` décide lui-même
 * s'il a quelque chose à relire (requête déjà en cours, fenêtre fermée…).
 */
export function pollWhileVisible(run: () => void, everyMs = LIVE_REFRESH_MS): void {
  let lastRun = Date.now();
  let id: ReturnType<typeof setInterval> | null = null;
  let destroyed = false;

  const tick = () => {
    if (destroyed || document.visibilityState !== 'visible') return;
    lastRun = Date.now();
    run();
  };
  const start = () => { if (id !== null) clearInterval(id); id = setInterval(tick, everyMs); };

  const onVisibility = () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastRun < RETURN_MIN_GAP_MS) return;
    // Différé d'un tour : le rechargement complet « après 5 min d'absence » des tableaux de bord
    // (écouteur synchrone) passe d'abord ; `run` voit alors des requêtes en cours et ne double rien.
    setTimeout(() => { if (destroyed) return; tick(); start(); });
  };

  start();
  document.addEventListener('visibilitychange', onVisibility);
  inject(DestroyRef).onDestroy(() => {
    destroyed = true;
    if (id !== null) clearInterval(id);
    document.removeEventListener('visibilitychange', onVisibility);
  });
}
