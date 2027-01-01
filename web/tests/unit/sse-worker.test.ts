import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_AFTER_MS, sse } from '@/api/stream';
import { createHub, type FromWorker, type ToWorker } from '@/api/sse-worker';
import { FakeEventSource, asEventSource } from './fake-event-source';

const open = (url: string): ToWorker => ({ type: 'open', url, names: ['message', 'agents'], retry: { initialMs: 100, maxMs: 400 } });
const port = () => {
  const got: FromWorker[] = [];
  return { got, postMessage: (m: FromWorker) => void got.push(m) };
};

describe('streams shared by every window', () => {
  beforeEach(() => FakeEventSource.reset());

  it('opens one connection for two windows and closes it with the last', () => {
    const hub = createHub(asEventSource);
    const [a, b] = [port(), port()];
    hub.message(a, open('http://api.test/e?workspace_id=1'));
    const es = FakeEventSource.last();
    es.onopen?.(new Event('open'));
    hub.message(b, open('http://api.test/e?workspace_id=1'));
    expect(FakeEventSource.last()).toBe(es);
    expect(b.got).toEqual([{ type: 'open' }]);
    es.emit('x', { id: '7', event: 'agents' });
    for (const p of [a, b]) expect(p.got.at(-1)).toEqual({ type: 'event', id: '7', event: 'agents', data: 'x' });
    hub.message(a, { type: 'close' });
    expect(hub.size()).toBe(1);
    hub.message(b, { type: 'close' });
    expect(hub.size()).toBe(0);
    expect(es.readyState).toBe(2);
  });

  it('keeps another workspace apart', () => {
    const hub = createHub(asEventSource);
    const [a, b] = [port(), port()];
    hub.message(a, open('http://api.test/e?workspace_id=1'));
    hub.message(b, open('http://api.test/e?workspace_id=2'));
    FakeEventSource.last().emit('x', { id: '1' });
    expect(a.got).toEqual([]);
    expect(hub.size()).toBe(2);
  });
});

describe('a hidden window', () => {
  let hidden = false;
  const show = (v: boolean) => {
    hidden = !v;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => {
    FakeEventSource.reset();
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  });
  afterEach(() => {
    hidden = false;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const opts = { baseUrl: 'http://api.test', EventSource: asEventSource, pauseHidden: true };

  it('drops its stream and resumes after the last event', () => {
    const h = sse('/t', () => {}, opts);
    const first = FakeEventSource.last();
    first.emit('x', { id: '4.0' });
    show(false);
    vi.advanceTimersByTime(HIDDEN_AFTER_MS - 1);
    expect(first.readyState).not.toBe(2);
    vi.advanceTimersByTime(1);
    expect(first.readyState).toBe(2);
    show(true);
    expect(FakeEventSource.last()).not.toBe(first);
    expect(FakeEventSource.last().params.get('last_event_id')).toBe('4.0');
    h.close();
  });

  it('keeps it when there is nothing to resume after', () => {
    const h = sse('/t', () => {}, opts);
    show(false);
    vi.advanceTimersByTime(HIDDEN_AFTER_MS * 2);
    expect(FakeEventSource.last().readyState).not.toBe(2);
    h.close();
  });
});
