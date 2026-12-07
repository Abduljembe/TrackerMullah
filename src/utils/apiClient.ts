import { auth } from '../lib/firebase.ts';

let fetchInstalled = false;

function isSameOriginApiRequest(input: RequestInfo | URL): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
    if (!rawUrl) return false;
    const resolved = new URL(rawUrl, window.location.origin);
    return resolved.origin === window.location.origin && resolved.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

async function buildAuthenticatedInit(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<RequestInit | undefined> {
  if (!isSameOriginApiRequest(input)) {
    return init;
  }

  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      const headers = new Headers(
        init?.headers || (input instanceof Request ? input.headers : undefined)
      );
      if (!headers.has('Authorization')) {
        const token = await currentUser.getIdToken();
        if (token) {
          headers.set('Authorization', `Bearer ${token}`);
        }
      }
      return { ...init, headers };
    }
  } catch {
    // Proceed with original request if token lookup transiently fails
  }

  return init;
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const authedInit = await buildAuthenticatedInit(input, init);
  return globalThis.fetch(input, authedInit);
}

export function installAuthenticatedFetch(): void {
  if (fetchInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  fetchInstalled = true;

  const nativeFetch = window.fetch.bind(window);
  const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const authedInit = await buildAuthenticatedInit(input, init);
    return nativeFetch(input, authedInit);
  };

  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (desc && !desc.configurable) {
      // Getter-only non-configurable window.fetch (e.g. strict iframe/browser wrapper) — use apiFetch directly
      return;
    }
    Object.defineProperty(window, 'fetch', {
      value: wrappedFetch,
      configurable: true,
      writable: true,
    });
  } catch {
    // Ignore read-only Window.fetch environments; protected routes use apiFetch directly
  }
}
