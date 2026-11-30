import { h, render } from 'preact';
import { LocationProvider, useLocation } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppBootstrap } from '../src/app-context';
import { Header } from '../src/components/Header';
import type { TranslationMetadata } from '../src/lib/types';

vi.mock('../src/lib/content-repository', () => ({
  ContentRepository: {
    open: () => new Promise(() => {})
  },
  Synchronizer: class {}
}));

const metadata: TranslationMetadata = {
  translation: {
    id: 'kjv',
    name: 'King James Version',
    shortName: 'KJV',
    siteName: 'Armorer',
    tagline: 'Test',
    language: 'en',
    license: 'Public Domain',
    attribution: 'KJV',
    baseUrl: '/',
    canonId: 'protestant-66'
  },
  books: [
    { id: 'genesis', title: 'Genesis', slug: 'genesis', testament: 'old', aliases: ['gen'], chapterCount: 50 },
    { id: 'john', title: 'John', slug: 'john', testament: 'new', aliases: ['jn'], chapterCount: 21 }
  ]
};

interface TestHistory {
  entries: string[];
  index: number;
  pendingBackResolvers: Array<() => void>;
  autoFlushBack: boolean;
  flushBack: () => void;
  goBack: () => void;
  restore: () => void;
}

function installControlledHistory(initialUrl: string): TestHistory {
  const originalPushState = window.history.pushState.bind(window.history);
  const originalReplaceState = window.history.replaceState.bind(window.history);
  const originalBack = window.history.back.bind(window.history);

  originalReplaceState(null, '', initialUrl);

  const state: TestHistory = {
    entries: [initialUrl],
    index: 0,
    pendingBackResolvers: [],
    autoFlushBack: true,
    flushBack() {
      const callbacks = state.pendingBackResolvers.splice(0);
      for (const callback of callbacks) callback();
    },
    goBack() {
      if (state.index <= 0) return;
      state.index -= 1;
      originalReplaceState(null, '', state.entries[state.index]);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
    restore() {
      window.history.pushState = originalPushState;
      window.history.replaceState = originalReplaceState;
      window.history.back = originalBack;
    }
  };

  window.history.pushState = ((data: unknown, unused: string, url?: string | URL | null) => {
    const next = typeof url === 'string' ? url : url ? url.toString() : window.location.pathname + window.location.search + window.location.hash;
    state.entries = state.entries.slice(0, state.index + 1);
    state.entries.push(next);
    state.index = state.entries.length - 1;
    originalReplaceState(data, unused, next);
  }) as typeof window.history.pushState;

  window.history.replaceState = ((data: unknown, unused: string, url?: string | URL | null) => {
    const next = typeof url === 'string' ? url : url ? url.toString() : window.location.pathname + window.location.search + window.location.hash;
    state.entries[state.index] = next;
    originalReplaceState(data, unused, next);
  }) as typeof window.history.replaceState;

  window.history.back = (() => {
    const apply = () => {
      if (state.index <= 0) return;
      state.index -= 1;
      originalReplaceState(null, '', state.entries[state.index]);
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    if (state.autoFlushBack) {
      window.setTimeout(apply, 0);
    } else {
      state.pendingBackResolvers.push(apply);
    }
  }) as typeof window.history.back;

  return state;
}

async function flushMicrotasks(turns = 4) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

function setInputValue(input: HTMLInputElement, next: string) {
  input.value = next;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Header search input and history synchronization', () => {
  let container: HTMLDivElement;
  let testHistory: TestHistory;
  let routeFn: (url: string, replace?: boolean) => void;

  function Harness() {
    const location = useLocation();
    routeFn = location.route;
    return h('div', null, [
      h(Header, null),
      h('a', { href: '/genesis/1/#1', id: 'result-link' }, 'Genesis 1:1')
    ]);
  }

  function mountAt(initialUrl: string) {
    testHistory = installControlledHistory(initialUrl);
    container = document.createElement('div');
    document.body.appendChild(container);
    render(
      h(AppBootstrap, {
        initialMetadata: metadata,
        children: h(LocationProvider, { scope: '/' }, h(Harness, null))
      }),
      container
    );
    return container.querySelector<HTMLInputElement>('#search')!;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    if (container) {
      render(null, container);
      container.remove();
    }
    testHistory?.restore();
    vi.useRealTimers();
  });

  it('does not revert a backspace that occurs right after a 120ms debounce tick before effects paint', async () => {
    const input = mountAt('/john/3/#16');
    await flushMicrotasks();

    setInputValue(input, 'beginning');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(window.location.search).toBe('?q=beginning');

    // Delete one character and let the 120ms debounce tick fire and commit
    setInputValue(input, 'beginnin');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(window.location.search).toBe('?q=beginnin');

    // Immediately press Backspace again before requestAnimationFrame / afterPaint runs
    setInputValue(input, 'beginni');
    await flushMicrotasks();
    expect(input.value).toBe('beginni');

    // Even after any deferred timers/frames flush, the input must NOT revert to 'beginnin'
    vi.advanceTimersByTime(50);
    await flushMicrotasks();
    expect(input.value).toBe('beginni');

    // Continue deleting before the microtask of the next 120ms tick even commits
    vi.advanceTimersByTime(70);
    setInputValue(input, 'beginn');
    await flushMicrotasks();
    expect(input.value).toBe('beginn');

    // Delete all the way to empty and verify clean return to reader
    setInputValue(input, '');
    await flushMicrotasks();
    vi.advanceTimersByTime(130);
    await flushMicrotasks();
    expect(input.value).toBe('');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/john/3/#16');
  });

  it('clears cleanly without restoring the previous query after pagination and slow backspacing', async () => {
    const input = mountAt('/john/3/#16');
    await flushMicrotasks();

    setInputValue(input, 'beginning');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/john/3/?q=beginning#16');

    // Simulate clicking page 2 in SearchResults (pushes ?q=beginning&p=2)
    routeFn('/john/3/?q=beginning&p=2#16', false);
    await flushMicrotasks();
    expect(window.location.search).toBe('?q=beginning&p=2');

    // Backspace crossing a 120ms debounce tick
    setInputValue(input, 'beginnin');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(window.location.search).toBe('?q=beginnin');

    // Backspace down to empty string
    setInputValue(input, '');
    await flushMicrotasks();
    vi.advanceTimersByTime(130);
    await flushMicrotasks();

    expect(input.value).toBe('');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/john/3/#16');
  });

  it('clears cleanly via Escape after pagination in under 120ms', async () => {
    const input = mountAt('/john/3/#16');
    await flushMicrotasks();

    setInputValue(input, 'beginning');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();

    routeFn('/john/3/?q=beginning&p=2#16', false);
    await flushMicrotasks();

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushMicrotasks();
    vi.advanceTimersByTime(130);
    await flushMicrotasks();

    expect(input.value).toBe('');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/john/3/#16');
  });

  it('cancels the pending debounce timer on external result navigation within 120ms', async () => {
    const input = mountAt('/john/3/?q=beginning');
    await flushMicrotasks();

    setInputValue(input, 'beginnin');
    await flushMicrotasks();
    vi.advanceTimersByTime(40);

    // Click a search result before the 120ms debounce fires
    const resultLink = container.querySelector<HTMLAnchorElement>('#result-link')!;
    resultLink.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    await flushMicrotasks();

    // Advance past 120ms: the cancelled timer must NOT re-append ?q=beginnin
    vi.advanceTimersByTime(200);
    await flushMicrotasks();

    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/genesis/1/#1');
    expect(input.value).toBe('');
  });

  it('cancels the pending debounce timer when clicking the brand link within 120ms', async () => {
    const input = mountAt('/');
    await flushMicrotasks();

    setInputValue(input, 'grace');
    await flushMicrotasks();
    vi.advanceTimersByTime(40);

    const brand = container.querySelector<HTMLAnchorElement>('.brand')!;
    brand.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    await flushMicrotasks();

    vi.advanceTimersByTime(200);
    await flushMicrotasks();

    expect(window.location.pathname + window.location.search).toBe('/');
    expect(input.value).toBe('');
  });

  it('does not wipe new input when async popstate from history.back() arrives after clearing', async () => {
    const input = mountAt('/john/3/#16');
    testHistory.autoFlushBack = false;
    await flushMicrotasks();

    // Enter search from reader (pushes search entry)
    setInputValue(input, 'love');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(window.location.search).toBe('?q=love');

    // Clear search -> triggers history.back(), whose popstate hasn't arrived yet
    setInputValue(input, '');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(testHistory.pendingBackResolvers).toHaveLength(1);

    // User immediately starts typing a new query before popstate arrives
    setInputValue(input, 'grace');
    await flushMicrotasks();
    expect(input.value).toBe('grace');

    // Now the async popstate from history.back() arrives
    testHistory.flushBack();
    await flushMicrotasks();
    expect(input.value).toBe('grace');

    // After 120ms, the new query commits cleanly onto the reader URL
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(input.value).toBe('grace');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/john/3/?q=grace#16');
    expect(testHistory.entries).toEqual(['/john/3/#16', '/john/3/?q=grace#16']);
  });

  it('syncs input on browser Back/Forward navigation and clears on Enter-to-reference', async () => {
    const input = mountAt('/john/3/#16');
    await flushMicrotasks();

    setInputValue(input, 'love');
    await flushMicrotasks();
    vi.advanceTimersByTime(120);
    await flushMicrotasks();
    expect(window.location.search).toBe('?q=love');

    // Browser Back returns to reader and clears search input
    testHistory.goBack();
    await flushMicrotasks();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/john/3/#16');
    expect(input.value).toBe('');

    // Reference Enter within 120ms navigates and clears input
    setInputValue(input, 'John 4:3');
    await flushMicrotasks();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flushMicrotasks();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/john/4/#3');
    expect(input.value).toBe('');
  });
});
