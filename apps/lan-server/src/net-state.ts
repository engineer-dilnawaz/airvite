/** Where this computer is, as its own window shows it: on a network, between two, or on none. */
export type NetState = "local" | "switching" | "none";

/** How long a change settles before it's called final, as on the phones: Wi-Fi often drops for a moment on the way to the next. */
export const SETTLE_MS = 4_000;

/**
 * Turns what the host sees on each look (a network by its id, or none) into what its window says. Leaving a network,
 * or moving to another, shows "switching" first; where it ended up is said once it has settled, unless a network
 * turns up sooner. The same rules as NetWatch on Android.
 */
export function netSettler(first: string | undefined, emit: (state: NetState) => void, settleMs = SETTLE_MS) {
  let state: NetState = first ? "local" : "none";
  let last = first;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (next: NetState) => {
    if (next === state) return;
    state = next;
    emit(next);
  };
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    state: () => state,
    /** A look's result: the network's id, or undefined for none. */
    seen(network: string | undefined) {
      const was = last;
      last = network;
      if (state === "local" && network !== was) {
        set("switching");
        stop();
        timer = setTimeout(() => {
          timer = undefined;
          set(last ? "local" : "none");
        }, settleMs);
        timer.unref?.();
      } else if (state === "switching" && !network) {
        // While settling only a network ends it early; none waits for the timer.
      } else {
        stop();
        set(network ? "local" : "none");
      }
    },
    close: stop,
  };
}
