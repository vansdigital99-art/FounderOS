/**
 * One connection per stream for every window and tab of the app. A browser
 * opens at most 6 HTTP/1.1 connections to a server; with two or three streams
 * per window, a second or third window would leave none for anything else.
 */
import { connect, type SseHandle } from './sse-core';

export type ToWorker = { type: 'open'; url: string; names: string[]; retry: { initialMs: number; maxMs: number } } | { type: 'close' };
export type FromWorker =
  | { type: 'open' }
  | { type: 'event'; id: string; event: string; data: string }
  | { type: 'error'; closed: boolean; retryInMs: number | null };

type Port = Pick<MessagePort, 'postMessage'>;
type Stream = { handle: SseHandle; ports: Set<Port>; live: boolean };

export function createHub(ES: typeof EventSource) {
  const streams = new Map<string, Stream>();
  const leave = (port: Port) => {
    for (const [key, s] of streams) {
      if (!s.ports.delete(port) || s.ports.size > 0) continue;
      s.handle.close();
      streams.delete(key);
    }
  };
  return {
    size: () => streams.size,
    message(port: Port, m: ToWorker) {
      leave(port);
      if (m.type !== 'open') return;
      const key = `${m.url} ${m.names.join(',')}`;
      const joined = streams.get(key);
      if (joined) {
        joined.ports.add(port);
        if (joined.live) port.postMessage({ type: 'open' } satisfies FromWorker);
        return;
      }
      const ports = new Set<Port>([port]);
      const tell = (msg: FromWorker) => ports.forEach((p) => p.postMessage(msg));
      const handle = connect({
        url: (lastId) => {
          const url = new URL(m.url);
          if (lastId) url.searchParams.set('last_event_id', lastId);
          return url.toString();
        },
        names: m.names,
        retry: m.retry,
        ES,
        onEvent: (e) => tell({ type: 'event', ...e }),
        onOpen: () => {
          stream.live = true;
          tell({ type: 'open' });
        },
        onError: (e) => {
          stream.live = false;
          tell({ type: 'error', ...e });
        },
      });
      const stream: Stream = { handle, ports, live: false };
      streams.set(key, stream);
    },
  };
}

// In the worker itself (a test imports createHub only).
const scope = globalThis as unknown as { onconnect?: ((e: MessageEvent) => void) | null; SharedWorkerGlobalScope?: unknown };
if (scope.SharedWorkerGlobalScope) {
  const hub = createHub(EventSource);
  scope.onconnect = (e) => {
    const port = e.ports[0]!;
    port.onmessage = (ev: MessageEvent<ToWorker>) => hub.message(port, ev.data);
  };
}
