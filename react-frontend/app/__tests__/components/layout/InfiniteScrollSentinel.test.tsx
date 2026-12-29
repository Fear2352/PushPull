import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { InfiniteScrollSentinel } from "@/components/layout/InfiniteScrollSentinel";

// `happy-dom` provides a stub `IntersectionObserver` but it does not
// actually observe anything, so the component-under-test never sees
// `isIntersecting: true`. Swap it out for a controllable fake that
// lets the tests trigger intersections on demand.

interface FakeObserver {
  callback: IntersectionObserverCallback;
  observed: Element[];
  disconnected: boolean;
  rootMargin: string;
}

const createdObservers: FakeObserver[] = [];
const realIntersectionObserver = globalThis.IntersectionObserver;

class FakeIntersectionObserver {
  public callback: IntersectionObserverCallback;
  public observed: Element[] = [];
  public disconnected = false;
  public rootMargin: string;

  constructor(
    cb: IntersectionObserverCallback,
    options?: IntersectionObserverInit
  ) {
    this.callback = cb;
    this.rootMargin = options?.rootMargin ?? "0px";
    createdObservers.push(this as unknown as FakeObserver);
  }

  observe(el: Element) {
    this.observed.push(el);
  }

  unobserve(el: Element) {
    this.observed = this.observed.filter((e) => e !== el);
  }

  disconnect() {
    this.disconnected = true;
    this.observed = [];
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

beforeEach(() => {
  createdObservers.length = 0;
  (globalThis as { IntersectionObserver: unknown }).IntersectionObserver =
    FakeIntersectionObserver;
});

afterEach(() => {
  cleanup();
  (globalThis as { IntersectionObserver: unknown }).IntersectionObserver =
    realIntersectionObserver;
});

function trigger(observer: FakeObserver, isIntersecting: boolean) {
  const entry = {
    isIntersecting,
    target: observer.observed[0],
  } as unknown as IntersectionObserverEntry;
  observer.callback([entry], observer as unknown as IntersectionObserver);
}

describe("InfiniteScrollSentinel", () => {
  it("creates an IntersectionObserver on mount when enabled", () => {
    render(
      <InfiniteScrollSentinel onIntersect={() => {}} enabled={true} />
    );
    expect(createdObservers).toHaveLength(1);
    expect(createdObservers[0].observed).toHaveLength(1);
  });

  it("does not create an observer when enabled=false", () => {
    render(
      <InfiniteScrollSentinel onIntersect={() => {}} enabled={false} />
    );
    expect(createdObservers).toHaveLength(0);
  });

  it("fires onIntersect when the sentinel enters the viewport", () => {
    const onIntersect = vi.fn();
    render(
      <InfiniteScrollSentinel onIntersect={onIntersect} enabled={true} />
    );
    trigger(createdObservers[0], true);
    expect(onIntersect).toHaveBeenCalledTimes(1);
  });

  it("does not fire onIntersect on a non-intersecting entry", () => {
    const onIntersect = vi.fn();
    render(
      <InfiniteScrollSentinel onIntersect={onIntersect} enabled={true} />
    );
    trigger(createdObservers[0], false);
    expect(onIntersect).not.toHaveBeenCalled();
  });

  it("disconnects the observer on unmount", () => {
    const { unmount } = render(
      <InfiniteScrollSentinel onIntersect={() => {}} enabled={true} />
    );
    expect(createdObservers[0].disconnected).toBe(false);
    unmount();
    expect(createdObservers[0].disconnected).toBe(true);
  });

  it("uses the provided rootMargin", () => {
    render(
      <InfiniteScrollSentinel
        onIntersect={() => {}}
        enabled={true}
        rootMargin="200px"
      />
    );
    expect(createdObservers[0].rootMargin).toBe("200px");
  });

  it("defaults rootMargin to 400px", () => {
    render(
      <InfiniteScrollSentinel onIntersect={() => {}} enabled={true} />
    );
    expect(createdObservers[0].rootMargin).toBe("400px");
  });

  it("renders children below the sentinel", () => {
    const { getByText } = render(
      <InfiniteScrollSentinel onIntersect={() => {}} enabled={true}>
        <span>Loading more...</span>
      </InfiniteScrollSentinel>
    );
    expect(getByText("Loading more...")).toBeInTheDocument();
  });

  it("re-creates the observer when enabled flips false → true", () => {
    const { rerender } = render(
      <InfiniteScrollSentinel onIntersect={() => {}} enabled={false} />
    );
    expect(createdObservers).toHaveLength(0);
    rerender(
      <InfiniteScrollSentinel onIntersect={() => {}} enabled={true} />
    );
    expect(createdObservers).toHaveLength(1);
  });
});
