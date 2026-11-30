import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { useApp } from '../app-context';
import { parseReferenceQuery, referenceUrl } from '../lib/reference';
import { withBase } from '../lib/urls';
import logo from '../img/book_white.png';

function currentWindowUrl() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function Header() {
  const location = useLocation();
  const { manifest } = useApp();
  const [value, setValue] = useState(location.query.q ?? '');
  const timer = useRef<number>();
  const ownedSearchUrl = useRef<string | null>(null);
  const expectedUrl = useRef<string | null>(null);
  const prevLocation = useRef({ url: location.url, path: location.path, q: location.query.q });

  function clearTimer() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }

  useLayoutEffect(() => clearTimer, []);

  useLayoutEffect(() => {
    const prev = prevLocation.current;
    prevLocation.current = { url: location.url, path: location.path, q: location.query.q };
    if (location.url === prev.url) return;

    if (location.url === expectedUrl.current) {
      expectedUrl.current = null;
      return;
    }

    expectedUrl.current = null;
    ownedSearchUrl.current = null;

    if (location.path !== prev.path || location.query.q !== prev.q) {
      clearTimer();
      setValue(location.query.q ?? '');
    }
  }, [location.url, location.path, location.query.q]);

  function updateQuery(next: string) {
    setValue(next);
    clearTimer();
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const url = new URL(window.location.href);
      const currentUrl = `${url.pathname}${url.search}${url.hash}`;
      const hadQuery = url.searchParams.has('q');
      const ownsEntry = ownedSearchUrl.current === currentUrl;

      if (next) url.searchParams.set('q', next);
      else url.searchParams.delete('q');
      url.searchParams.delete('p');

      if (!next && ownsEntry) {
        ownedSearchUrl.current = null;
        expectedUrl.current = `${url.pathname}${url.search}`;
        history.back();
        return;
      }

      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      if (nextUrl === currentUrl) return;

      const pushSearchEntry = Boolean(next) && !hadQuery;
      ownedSearchUrl.current = next && (pushSearchEntry || ownsEntry) ? nextUrl : null;
      expectedUrl.current = nextUrl === prevLocation.current.url ? null : nextUrl;
      location.route(nextUrl, !pushSearchEntry);
    }, 120);
  }

  function goToReference() {
    const reference = parseReferenceQuery(value, manifest.books);
    if (!reference) return false;
    clearTimer();
    const replaceSearchEntry = ownedSearchUrl.current === currentWindowUrl();
    ownedSearchUrl.current = null;
    expectedUrl.current = null;
    setValue('');
    location.route(withBase(referenceUrl(reference)), replaceSearchEntry);
    return true;
  }

  function handleBrandClick(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    clearTimer();
    ownedSearchUrl.current = null;
    expectedUrl.current = null;
    setValue('');
  }

  function addBookFilter() {
    if (/\bbook:/i.test(value)) return;
    updateQuery(`${value.trim()}${value.trim() ? ' ' : ''}book:`);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#search')?.focus());
  }

  return (
    <header class="app-header">
      <a href={withBase('/')} class="brand" aria-label={manifest.translation.siteName} onClick={handleBrandClick}>
        <img src={logo} width="45" height="45" alt="" />
        <span>{manifest.translation.siteName}</span>
      </a>
      <div class="search-box">
        <label class="visually-hidden" for="search">Search or go to a scripture reference</label>
        <input
          id="search"
          type="search"
          value={value}
          placeholder="Search/Go to..."
          autoComplete="off"
          onInput={(event) => updateQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && goToReference()) event.currentTarget.blur();
            if (event.key === 'Escape') updateQuery('');
          }}
        />
        <button type="button" class="book-filter" onClick={addBookFilter} title="Add book filter">book:</button>
      </div>
    </header>
  );
}
