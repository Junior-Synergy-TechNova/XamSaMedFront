import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { pollWhileVisible } from './live-refresh';

@Component({ selector: 'test-poller', template: '' })
class Poller {
  calls = 0;
  constructor() { pollWhileVisible(() => this.calls++, 1000); }
}

describe('pollWhileVisible', () => {
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('relit à chaque intervalle tant que l’onglet est visible', () => {
    const fixture = TestBed.createComponent(Poller);
    expect(fixture.componentInstance.calls).toBe(0);
    vi.advanceTimersByTime(3000);
    expect(fixture.componentInstance.calls).toBe(3);
  });

  it('ne lit rien quand l’onglet est caché, reprend au retour', () => {
    const fixture = TestBed.createComponent(Poller);
    visibility = 'hidden';
    vi.advanceTimersByTime(3000);
    expect(fixture.componentInstance.calls).toBe(0);
    visibility = 'visible';
    vi.advanceTimersByTime(1000);
    expect(fixture.componentInstance.calls).toBe(1);
  });

  it('relit immédiatement au retour sur l’onglet, puis reprend le rythme depuis ce moment', () => {
    const fixture = TestBed.createComponent(Poller);
    const instance = fixture.componentInstance;
    visibility = 'hidden';
    vi.advanceTimersByTime(6000);
    expect(instance.calls).toBe(0);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(0);
    expect(instance.calls).toBe(1);
    vi.advanceTimersByTime(999);
    expect(instance.calls).toBe(1);
    vi.advanceTimersByTime(1);
    expect(instance.calls).toBe(2);
  });

  it('pas de relecture au retour si la dernière est trop récente', () => {
    const fixture = TestBed.createComponent(Poller);
    visibility = 'hidden';
    vi.advanceTimersByTime(500);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(0);
    expect(fixture.componentInstance.calls).toBe(0);
  });

  it('s’arrête à la destruction du composant', () => {
    const fixture = TestBed.createComponent(Poller);
    const instance = fixture.componentInstance;
    fixture.destroy();
    vi.advanceTimersByTime(5000);
    expect(instance.calls).toBe(0);
  });
});
