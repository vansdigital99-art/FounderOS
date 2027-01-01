/** One EventSource that reopens itself. Used by a page (stream.ts) and by the shared worker (sse-worker.ts). */
export type SseMessage = {
  /** The SSE `id:` field ('' when the server sent none). */
  id: string;
  /** The SSE `event:` field, `message` when unnamed. */
  event: string;
  /** The raw `data:` payload. */
  data: string;
};

export type SseHandle = {
  close: () => void;
  lastEventId: () => string | undefined;
};

export type SseErrorInfo = { closed: boolean; retryInMs: number | null };

export type Connection = {
  /** The address to open, given the last event id seen. */
  url: (lastId: string | undefined) => string;
  names: readonly string[];
  lastEventId?: string;
  retry: { initialMs: number; maxMs: number };
  ES: typeof EventSource;
  onEvent: (msg: SseMessage) => void;
  onOpen?: () => void;
  onError?: (info: SseErrorInfo) => void;
};

/** pause() drops the connection and resume() opens it again after the last id seen. */
export function connect(c: Connection): SseHandle & { pause: () => void; resume: () => void } {
  let lastId = c.lastEventId;
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let delay = c.retry.initialMs;
  let stopped = false;

  const handler = (ev: Event) => {
    const m = ev as MessageEvent<string>;
    if (m.lastEventId) lastId = m.lastEventId;
    c.onEvent({ id: m.lastEventId ?? '', event: m.type, data: typeof m.data === 'string' ? m.data : String(m.data) });
  };

  const open = () => {
    timer = null;
    if (stopped) return;
    const es = new c.ES(c.url(lastId), { withCredentials: true });
    source = es;
    for (const name of c.names) es.addEventListener(name, handler);
    es.onopen = () => {
      delay = c.retry.initialMs;
      c.onOpen?.();
    };
    es.onerror = () => {
      if (stopped) return;
      if (es.readyState === c.ES.CLOSED) {
        const wait = delay;
        delay = Math.min(delay * 2, c.retry.maxMs);
        c.onError?.({ closed: true, retryInMs: wait });
        timer = setTimeout(open, wait);
      } else {
        c.onError?.({ closed: false, retryInMs: null });
      }
    };
  };
  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    source?.close();
    source = null;
  };

  open();

  return {
    close: stop,
    pause: stop,
    resume() {
      if (!stopped) return;
      stopped = false;
      open();
    },
    lastEventId: () => lastId,
  };
}
