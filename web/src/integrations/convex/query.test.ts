// @vitest-environment node
import { ConvexProvider } from "@resonant-projects/convex-solidjs";
import type { ConvexClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import {
  createComponent,
  createRenderEffect,
  createRoot,
  createSignal,
  flatten,
  flush,
} from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createQuery, createQueryWithStatus } from "./query";
import { describeLoad } from "./status";

type Listener = {
  args: unknown;
  onResult: (value: unknown) => void;
  onError?: (error: Error) => void;
  unsubscribe: () => void;
};
const subscriptions: Listener[] = [];
let oneShot: () => Promise<unknown> = () => new Promise(() => {});
const client = {
  setAuth: vi.fn(),
  onUpdate(
    _query: unknown,
    args: unknown,
    onResult: Listener["onResult"],
    onError?: Listener["onError"],
  ) {
    const unsubscribe = vi.fn();
    subscriptions.push({ args, onResult, onError, unsubscribe });
    return Object.assign(unsubscribe, { getCurrentValue: () => undefined });
  },
  query: vi.fn((_query: unknown, _args: unknown) => oneShot()),
};

const listQuery = makeFunctionReference<"query", { id: string }, string | null>(
  "items:list",
);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  subscriptions.length = 0;
  oneShot = () => new Promise(() => {});
  client.query.mockReset();
  vi.restoreAllMocks();
});

/** Effects run when the root settles, so set up inside it and act outside. */
function mount<T>(setup: () => T): T & { dispose: () => void } {
  let view!: T;
  const dispose = createRoot((dispose) => {
    const tree = createComponent(ConvexProvider, {
      client: client as unknown as ConvexClient,
      get children() {
        view = setup();
        return null;
      },
    });
    createRenderEffect(
      () => flatten(tree),
      () => {},
    );
    return dispose;
  });
  flush();
  return { ...view, dispose };
}

describe("query argument identity", () => {
  it("keeps one subscription and its data when equal args are rebuilt", () => {
    const view = mount(() => {
      const [tick, setTick] = createSignal(0);
      const args = () => {
        tick();
        return { id: "a" };
      };
      return {
        setTick,
        status: createQueryWithStatus(listQuery, args),
        plain: createQuery(listQuery, args),
      };
    });
    for (const listener of subscriptions) listener.onResult("first");
    view.setTick(1);
    flush();
    expect(subscriptions).toHaveLength(2);
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(view.status.data()).toBe("first");
    expect(view.plain()).toBe("first");
    view.dispose();
    for (const listener of subscriptions) {
      expect(listener.unsubscribe).toHaveBeenCalledTimes(1);
    }
  });

  it("resubscribes when the args change", () => {
    const view = mount(() => {
      const [id, setId] = createSignal("a");
      createQueryWithStatus(listQuery, () => ({ id: id() }));
      return { setId };
    });
    view.setId("b");
    flush();
    expect(subscriptions.map((listener) => listener.args)).toEqual([
      { id: "a" },
      { id: "b" },
    ]);
    view.dispose();
  });
});

describe("status query lifecycle", () => {
  it("ignores earlier record callbacks and one-shot replies after changing records", async () => {
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    client.query
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const view = mount(() => {
      const [id, setId] = createSignal("a");
      return {
        setId,
        status: createQueryWithStatus(listQuery, () => ({ id: id() })),
      };
    });
    view.setId("b");
    flush();
    const [previous, current] = subscriptions;
    expect(previous.unsubscribe).toHaveBeenCalledTimes(1);
    expect(current.args).toEqual({ id: "b" });
    expect(view.status.isLoading()).toBe(true);

    first.resolve("stale one-shot result");
    await settle();
    flush();
    expect(view.status.data()).toBeUndefined();

    previous.onResult("stale live result");
    flush();
    previous.onError?.(new Error("stale subscription error"));
    flush();
    expect(view.status.data()).toBeUndefined();
    expect(view.status.error()).toBeNull();
    expect(view.status.isLoading()).toBe(true);

    second.resolve("second one-shot result");
    await settle();
    flush();
    expect(view.status.data()).toBe("second one-shot result");
    expect(view.status.isLoading()).toBe(false);
    view.dispose();
  });

  it("unsubscribes on disposal and ignores callbacks that arrive afterward", async () => {
    const pending = Promise.withResolvers<string>();
    oneShot = () => pending.promise;
    const view = mount(() => createQueryWithStatus(listQuery, { id: "a" }));
    const [listener] = subscriptions;

    view.dispose();
    expect(listener.unsubscribe).toHaveBeenCalledTimes(1);
    pending.resolve("result after disposal");
    await settle();
    flush();
    expect(view.data()).toBeUndefined();

    listener.onResult("live result after disposal");
    flush();
    listener.onError?.(new Error("error after disposal"));
    flush();
    expect(view.data()).toBeUndefined();
    expect(view.error()).toBeNull();
  });

  it("makes no requests when skipped and stops an active subscription on skip", async () => {
    const pending = Promise.withResolvers<string>();
    oneShot = () => pending.promise;
    const view = mount(() => {
      const [skip, setSkip] = createSignal(true);
      return {
        setSkip,
        status: createQueryWithStatus(listQuery, () =>
          skip() ? "skip" : { id: "a" },
        ),
      };
    });
    expect(subscriptions).toHaveLength(0);
    expect(client.query).not.toHaveBeenCalled();

    view.setSkip(false);
    flush();
    expect(subscriptions).toHaveLength(1);
    expect(client.query).toHaveBeenCalledExactlyOnceWith(listQuery, {
      id: "a",
    });
    const [listener] = subscriptions;
    listener.onResult("search results");
    flush();
    expect(view.status.data()).toBe("search results");

    view.setSkip(true);
    flush();
    expect(listener.unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscriptions).toHaveLength(1);
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(view.status.data()).toBeUndefined();
    listener.onResult("stale search results");
    flush();
    pending.resolve("stale one-shot results");
    await settle();
    flush();
    expect(view.status.data()).toBeUndefined();
    expect(view.status.error()).toBeNull();
    view.dispose();
    expect(listener.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("uses an initial null result as a missing record and accepts later live data", async () => {
    oneShot = () => Promise.resolve(null);
    const view = mount(() => {
      const status = createQueryWithStatus(listQuery, { id: "a" });
      return { status, notice: describeLoad(status, "hypothesis") };
    });
    expect(view.notice.status()).toBe("Loading hypothesis...");
    await settle();
    flush();
    expect(view.status.data()).toBeNull();
    expect(view.status.isLoading()).toBe(false);
    expect(view.status.isError()).toBe(false);
    expect(view.notice.error()).toBe("Hypothesis not found.");

    subscriptions[0].onResult("created hypothesis");
    flush();
    expect(view.status.data()).toBe("created hypothesis");
    expect(view.notice.error()).toBeNull();
    view.dispose();
  });

  it("keeps the newer live result when the initial one-shot request finishes late", async () => {
    const pending = Promise.withResolvers<string>();
    oneShot = () => pending.promise;
    const view = mount(() => createQueryWithStatus(listQuery, { id: "a" }));
    subscriptions[0].onResult("current live result");
    flush();
    pending.resolve("older one-shot result");
    await settle();
    flush();
    expect(view.data()).toBe("current live result");
    expect(view.error()).toBeNull();
    expect(view.isLoading()).toBe(false);
    view.dispose();
  });

  it("reports a failed request and clears the failure on live recovery", async () => {
    const failure = new Error("request failed");
    oneShot = () => Promise.reject(failure);
    const view = mount(() => {
      const status = createQueryWithStatus(listQuery, { id: "a" });
      return { status, notice: describeLoad(status, "hypothesis") };
    });
    await settle();
    flush();
    expect(view.status.data()).toBeUndefined();
    expect(view.status.error()).toMatchObject({
      message: "request failed",
      cause: failure,
    });
    expect(view.status.isLoading()).toBe(false);
    expect(view.status.isError()).toBe(true);
    expect(view.notice.error()).toBe(
      "Unable to load hypothesis: request failed",
    );

    subscriptions[0].onResult("recovered live result");
    flush();
    expect(view.status.data()).toBe("recovered live result");
    expect(view.status.isError()).toBe(false);
    expect(view.notice.error()).toBeNull();
    view.dispose();
  });
});

describe("retrying a failed query", () => {
  it("drops the failed subscription and asks again with the same args", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    oneShot = () => Promise.reject(new Error("request failed"));
    const view = mount(() => createQueryWithStatus(listQuery, { id: "a" }));
    subscriptions[0].onError?.(new Error("request failed"));
    await settle();
    flush();
    expect(view.isError()).toBe(true);

    const second = Promise.withResolvers<string>();
    oneShot = () => second.promise;
    view.retry();
    flush();
    expect(subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscriptions.map((listener) => listener.args)).toEqual([
      { id: "a" },
      { id: "a" },
    ]);
    expect(client.query).toHaveBeenCalledTimes(2);
    expect(view.isError()).toBe(false);
    expect(view.isLoading()).toBe(true);

    subscriptions[1].onResult("recovered");
    flush();
    expect(view.data()).toBe("recovered");
    view.dispose();
  });

  it("does not subscribe while its args are skipped", () => {
    const view = mount(() => createQueryWithStatus(listQuery, () => "skip"));
    view.retry();
    flush();
    expect(subscriptions).toHaveLength(0);
    view.dispose();
  });
});

describe("query failure notices", () => {
  it("keeps request details out of notices and preserves the underlying cause", () => {
    const failure = new Error(
      "[CONVEX Q(items:list)] [Request ID: local-test] Server Error",
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = mount(() => {
      const status = createQueryWithStatus(listQuery, { id: "a" });
      return { status, notice: describeLoad(status, "hypothesis") };
    });
    subscriptions[0].onError?.(failure);
    flush();
    expect(view.notice.error()).toBe(
      "Unable to load hypothesis: The server could not complete this request.",
    );
    expect(view.status.error()?.cause).toBe(failure);
    expect(log).toHaveBeenCalledTimes(1);
    view.dispose();
  });

  it("keeps supplemental queries optional through loading, errors and recovery", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = mount(() => ({ plain: createQuery(listQuery, { id: "a" }) }));
    expect(view.plain()).toBeUndefined();
    expect(client.query).not.toHaveBeenCalled();
    subscriptions[0].onError?.(new Error("temporarily unavailable"));
    flush();
    expect(view.plain()).toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
    subscriptions[0].onResult("recovered");
    flush();
    expect(view.plain()).toBe("recovered");
    view.dispose();
  });
});

describe("a query the backend does not have", () => {
  it("reports an error and no data, without throwing", async () => {
    const missing = new Error("Could not find public function for 'x:y'");
    oneShot = () => Promise.reject(missing);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = mount(() => ({
      status: createQueryWithStatus(listQuery, () => ({ id: "a" })),
    }));
    expect(subscriptions).toHaveLength(1);
    subscriptions[0]?.onError?.(missing);
    flush();
    expect(view.status.isError()).toBe(true);
    await settle();
    flush();
    expect(view.status.data()).toBeUndefined();
    expect(view.status.error()?.message).toContain("Could not find");
    expect(view.status.isLoading()).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
    view.dispose();
    log.mockRestore();
  });
});
