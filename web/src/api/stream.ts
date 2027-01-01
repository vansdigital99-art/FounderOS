import { API_BASE_URL, apiUrl } from './config';
import { connect, type SseHandle, type SseMessage } from './sse-core';
import type { FromWorker, ToWorker } from './sse-worker';
import { getWorkspaceId } from './workspace';

export type { SseHandle, SseMessage };

/**
 * Stream helpers (SPEC §6.4, §6.5).
 *
 * EventSource and WebSocket cannot set headers, so the workspace goes in the
 * `workspace_id` query parameter and the session rides on cookies.
 *
 * Resume: while the browser reconnects on its own it sends `Last-Event-ID`
 * itself. When the stream is closed for good (an HTTP error, or the server
 * ended it) sse() opens a new one with backoff and passes the last id it saw
 * as `last_event_id`, because a new EventSource cannot set that header.
 *
 * A browser allows 6 connections to one HTTP/1.1 server across all windows,
 * and every stream holds one. So streams that only carry live news are
 * `shared` (one connection for all windows, sse-worker.ts), and a stream that
 * can resume is dropped while its window is hidden (`pauseHidden`).
 */
export type SseOptions = {
  /** Named events to listen for, besides unnamed `message` events. */
  events?: readonly string[];
  /** Resume after this id on the first connection. */
  lastEventId?: string;
  /** Defaults to the current workspace. Pass null to send none. */
  workspaceId?: string | null;
  baseUrl?: string;
  onOpen?: () => void;
  /** Called on every error; `closed` is true when sse() will reconnect itself. */
  onError?: (info: { closed: boolean; retryInMs: number | null }) => void;
  /** Backoff for reopening a closed stream. */
  retry?: { initialMs: number; maxMs: number };
  /** One connection for every window. Only for streams that send nothing but live events on a first connect. */
  shared?: boolean;
  /** Drop the connection while the window is hidden and resume after the last id on return. */
  pauseHidden?: boolean;
  /** Injected for tests; defaults to the global EventSource. */
  EventSource?: typeof EventSource;
};

export const QUERY_WORKSPACE = 'workspace_id';
export const QUERY_LAST_EVENT_ID = 'last_event_id';

export function sse(path: string, onEvent: (msg: SseMessage) => void, opts: SseOptions = {}): SseHandle {
  const ES = opts.EventSource ?? globalThis.EventSource;
  const retry = opts.retry ?? { initialMs: 1000, maxMs: 30_000 };
  const workspaceId = opts.workspaceId === undefined ? getWorkspaceId() : opts.workspaceId;
  const names = ['message', ...(opts.events ?? []).filter((e) => e !== 'message')];

  const url = (lastId: string | undefined) => apiUrl(path, { [QUERY_WORKSPACE]: workspaceId, [QUERY_LAST_EVENT_ID]: lastId }, opts.baseUrl ?? API_BASE_URL);

  if (opts.shared && !opts.EventSource && !opts.lastEventId && typeof SharedWorker === 'function') {
    return sharedStream({ type: 'open', url: url(undefined), names, retry }, onEvent, opts);
  }
  const conn = connect({ url, names, lastEventId: opts.lastEventId, retry, ES, onEvent, onOpen: opts.onOpen, onError: opts.onError });
  if (!opts.pauseHidden || typeof document === 'undefined') return conn;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const onVisibility = () => {
    clearTimeout(timer);
    if (!document.hidden) conn.resume();
    // Without an id to resume after, events would be lost.
    else timer = setTimeout(() => conn.lastEventId() && conn.pause(), HIDDEN_AFTER_MS);
  };
  document.addEventListener('visibilitychange', onVisibility);
  onVisibility();
  return {
    lastEventId: conn.lastEventId,
    close() {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      conn.close();
    },
  };
}

/** A short look at another window keeps the stream. */
export const HIDDEN_AFTER_MS = 5000;

function sharedStream(open: ToWorker, onEvent: (msg: SseMessage) => void, opts: SseOptions): SseHandle {
  let lastId: string | undefined;
  const { port } = new SharedWorker(new URL('./sse-worker.ts', import.meta.url), { type: 'module', name: 'fos-streams' });
  const post = (m: ToWorker) => port.postMessage(m);
  port.onmessage = (ev: MessageEvent<FromWorker>) => {
    const m = ev.data;
    if (m.type === 'open') opts.onOpen?.();
    else if (m.type === 'error') opts.onError?.({ closed: m.closed, retryInMs: m.retryInMs });
    else {
      if (m.id) lastId = m.id;
      onEvent({ id: m.id, event: m.event, data: m.data });
    }
  };
  // The worker can't see a page go away, or come back from the back button.
  const leave = () => post({ type: 'close' });
  const back = (e: PageTransitionEvent) => e.persisted && post(open);
  addEventListener('pagehide', leave);
  addEventListener('pageshow', back);
  post(open);
  return {
    lastEventId: () => lastId,
    close() {
      removeEventListener('pagehide', leave);
      removeEventListener('pageshow', back);
      leave();
      port.close();
    },
  };
}

/** `ws://` or `wss://` URL for an API path, with the workspace as a query parameter. */
export function wsUrl(path: string, opts: { workspaceId?: string | null; baseUrl?: string; query?: Record<string, string> } = {}): string {
  const workspaceId = opts.workspaceId === undefined ? getWorkspaceId() : opts.workspaceId;
  const http = apiUrl(path, { ...opts.query, [QUERY_WORKSPACE]: workspaceId }, opts.baseUrl ?? API_BASE_URL);
  return http.replace(/^http/, 'ws');
}

/** A WebSocket to the API. Cookies carry the session; the workspace rides in the query. */
export function ws(path: string, opts: { workspaceId?: string | null; baseUrl?: string; query?: Record<string, string>; protocols?: string | string[] } = {}): WebSocket {
  return new WebSocket(wsUrl(path, opts), opts.protocols);
}
