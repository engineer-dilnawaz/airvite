import { randomInt, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  PairAnswerRequestSchema,
  PairCancelSchema,
  PairCommitSchema,
  PairConfirmSchema,
  PairPasskeyAnswerSchema,
  PairPasskeyCommitSchema,
  PairPasskeyCommittedSchema,
  PairPasskeyRevealSchema,
  PairRevealSchema,
  PairStartRequestSchema,
  PairStartSchema,
  PASSKEY_ROUNDS,
  PROTOCOL_VERSION,
  routes,
  type KnownDevice,
  type PairMode,
  type ServerEvent,
} from "@landrop/protocol";
import type { z } from "zod";
import { HttpError } from "./chat.js";
import type { ContactsStore, PairedDevice } from "./contacts.js";
import type { Seen } from "./discovery.js";
import { commit, deviceIdOf, digits, nonce, passkeyCommit } from "./pair-crypto.js";
import { OTHER_BUILD, probeHealth } from "./peers.js";

/** How long a request waits for the other person to answer. */
const PAIR_EXPIRY_MS = 10 * 60 * 1000;
/** Wrong digits allowed in type mode before it's cancelled on both sides. */
const PAIR_TRIES = 3;
/** One step between the two laptops; a laptop that doesn't answer in this long is gone. */
const STEP_TIMEOUT_MS = 8_000;
/** How often an open pairing checks the other laptop is still there; two missed checks in a row end it. */
const WATCH_MS = 2_000;
export const OUTDATED = "That device needs the latest AirVite. Update it there, then try again.";

type FailReason = Extract<ServerEvent, { type: "pair:failed" }>["reason"];

/** A pairing in progress, from this laptop's side. */
interface Pairing {
  requestId: string;
  role: "asker" | "asked";
  mode: PairMode;
  /** The other laptop: who it says it is, its key once known, and where it answers. */
  other: { id: string; name: string; url: string; publicKey?: string; kind?: "phone" };
  mine: string;
  theirs?: string;
  /** The asked side's commitment, kept by the asker until the asked side reveals its value. */
  commitment?: string;
  /** The step where people check or type the code has opened. */
  ready?: boolean;
  /** What this side's screen shows: in type mode only the showing side (the asker) has any. */
  digits?: string;
  /** Type mode, on the showing side: the round of the proof it expects next, and that round's values so far. */
  proof?: { round: number; theirCommitment?: string; mine?: string };
  /** Type mode, on the typing side: a typed code is being proven, so another can't start alongside. */
  proving?: boolean;
  allowed?: boolean;
  confirmedHere?: boolean;
  confirmedThere?: boolean;
  triesLeft: number;
  expires: NodeJS.Timeout;
  /** Checks in a row the other laptop didn't answer. */
  missed?: number;
  watching?: boolean;
}

export interface PairingContext {
  contacts: ContactsStore;
  /** Sends to this laptop's own window, every tab of it. */
  tellWindow(event: ServerEvent): void;
  /** Throws unless the request comes from this laptop's own window. */
  windowOnly(request: FastifyRequest): void;
  /** A LANDrop that's here now, by id, as the peer directory knows it. */
  heard(id: string): Seen | undefined;
  /** What this laptop is called to others: its window's name. */
  selfName(): string;
  port(): number;
  /** This is a test build (AirVite Test, the dev app): only other test builds may pair with it, and real ones with real. */
  test: boolean;
  /** Where a request from another LANDrop came from. */
  addressOf(request: FastifyRequest): string;
  /** Another laptop asks to pair: kept in the window's Alerts, so a request closed by mistake can be opened again. */
  onIncoming(request: { requestId: string; fromId: string; name: string }): void;
  /** A device was just paired (or paired again). */
  onPaired(device: PairedDevice): void;
  /** How a pairing went, for its one notification: asked, then paired, declined, refused or failed. */
  onPairNews(news: { requestId: string; kind: "pair-asked" | "pair-done" | "pair-declined" | "pair-refused" | "pair-failed"; deviceId: string; name: string }): void;
  /** How a paired device is listed in the window. */
  listed(device: PairedDevice): KnownDevice;
}

const parse = <S extends z.ZodType>(schema: S, data: unknown): z.infer<S> => {
  const result = schema.safeParse(data);
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message ?? "Invalid request");
  return result.data;
};

/**
 * Pairing two LANDrops the way Bluetooth does. Both start by swapping keys: the asked side commits to a random value,
 * the asker reveals its own, the asked side reveals.
 *
 * Compare mode ("numeric comparison"): both work out the same 6 digits from both keys and both values, which never
 * cross the Wi-Fi, and both people check them.
 *
 * Type mode ("passkey entry"): the asker shows a random 6-digit code that only its screen gets; the asked person
 * types it, and their LANDrop proves it knows the code one bit at a time over 20 rounds, each side committing to the
 * bit before seeing the other's value. Neither side can fake a round without the bit, so a device in the middle gets
 * through with a one-in-a-million chance. A wrong code ends the proof and the asker shows a new one, since a failed
 * try gives away part of the old one.
 *
 * Ask mode (AirDrop's way, the default): the same as compare mode, but once the asked person accepts, each side
 * confirms by itself instead of asking its person to check digits. Nobody can steer the keys, but a device in the
 * middle at that moment would go unnoticed, so the security code (both keys' digits) stays in the chat's menu for
 * anyone who wants to check it later.
 *
 * Each side keeps the other only once both confirmed, and in type mode each confirms only after its own check.
 */
export function registerPairing(app: FastifyInstance, ctx: PairingContext) {
  const pairings = new Map<string, Pairing>();
  const self = ctx.contacts.identity();

  const post = async (url: string, path: string, body: unknown) => {
    const res = await fetch(url + path, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    });
    if (!res.ok) throw new HttpError(res.status === 426 ? 426 : 502, ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "That AirVite refused");
    return res.status === 204 ? undefined : ((await res.json()) as unknown);
  };

  const news = (p: Pairing, kind: Parameters<PairingContext["onPairNews"]>[0]["kind"]) =>
    ctx.onPairNews({ requestId: p.requestId, kind, deviceId: p.other.id, name: p.other.name });

  const end = (pairing: Pairing, reason: FailReason | undefined, tellOther: boolean) => {
    if (reason) news(pairing, reason === "declined" && pairing.role === "asker" ? "pair-refused" : "pair-failed");
    clearTimeout(pairing.expires);
    pairings.delete(pairing.requestId);
    if (reason) ctx.tellWindow({ type: "pair:failed", requestId: pairing.requestId, reason });
    if (reason && tellOther && reason !== "outdated" && reason !== "unreachable") {
      void post(pairing.other.url, routes.pairCancel, { requestId: pairing.requestId, reason }).catch(() => {});
    }
  };

  const begin = (pairing: Omit<Pairing, "expires" | "triesLeft">): Pairing => {
    const full: Pairing = {
      ...pairing,
      triesLeft: PAIR_TRIES,
      expires: setTimeout(() => end(full, "expired", true), PAIR_EXPIRY_MS),
    };
    full.expires.unref();
    pairings.set(full.requestId, full);
    return full;
  };

  /** Type mode, on the showing side: a new random code, and the proof starts again from its first round. */
  const newPasskey = (p: Pairing) => {
    p.digits = String(randomInt(1_000_000)).padStart(6, "0");
    p.proof = { round: 0 };
    ctx.tellWindow({ type: "pair:code", requestId: p.requestId, digits: p.digits, mode: p.mode, asker: true });
  };

  /** Both random values are known: open the step where people check, show, or type the code. */
  const showCode = (p: Pairing) => {
    p.ready = true;
    // Accepting was the whole of it: no code to check now.
    if (p.mode === "ask") return void confirmHere(p, true);
    if (p.mode === "type") {
      if (p.role === "asker") newPasskey(p);
      else ctx.tellWindow({ type: "pair:code", requestId: p.requestId, mode: p.mode, asker: false });
      return;
    }
    const [askerKey, askedKey] = p.role === "asker" ? [self.publicKey, p.other.publicKey!] : [p.other.publicKey!, self.publicKey];
    const [askerNonce, askedNonce] = p.role === "asker" ? [p.mine, p.theirs!] : [p.theirs!, p.mine];
    p.digits = digits(askerKey, askedKey, askerNonce, askedNonce);
    ctx.tellWindow({ type: "pair:code", requestId: p.requestId, digits: p.digits, mode: p.mode, asker: p.role === "asker" });
  };

  const bitOf = (code: number, round: number) => (code >> round) & 1;

  /** Type mode, on the typing side: proves to the showing side that this side was given its code, bit by bit. */
  const prove = async (p: Pairing, code: number) => {
    const [myKey, theirKey] = [self.publicKey, p.other.publicKey!];
    for (let round = 0; round < PASSKEY_ROUNDS; round++) {
      if (!pairings.has(p.requestId)) return;
      const bit = bitOf(code, round);
      const mine = nonce();
      let theirCommitment: string;
      let answer: z.infer<typeof PairPasskeyAnswerSchema>;
      try {
        const body = { requestId: p.requestId, round };
        theirCommitment = parse(
          PairPasskeyCommittedSchema,
          await post(p.other.url, routes.pairPasskeyCommit, { ...body, commitment: passkeyCommit(mine, p.requestId, round, myKey, theirKey, bit) }),
        ).commitment;
        answer = parse(PairPasskeyAnswerSchema, await post(p.other.url, routes.pairPasskeyReveal, { ...body, nonce: mine }));
      } catch {
        return end(p, "unreachable", false);
      }
      if ("wrong" in answer) {
        p.triesLeft = answer.triesLeft;
        if (p.triesLeft <= 0) end(p, "tries", false);
        else ctx.tellWindow({ type: "pair:retry", requestId: p.requestId, triesLeft: p.triesLeft });
        return;
      }
      // The other side committed before this side revealed: a match means it holds the same code, not a guess.
      if (passkeyCommit(answer.nonce, p.requestId, round, theirKey, myKey, bit) !== theirCommitment) return end(p, "mismatch", true);
    }
    // The other side only answers the last round once every bit of this side's matched its code.
    p.confirmedThere = true;
    await confirmHere(p, true);
  };

  /** Keeps the other laptop once both people confirmed. */
  const finishIfBoth = (p: Pairing) => {
    // Both confirmations can cross on the wire; the first to see both finishes it.
    if (!p.confirmedHere || !p.confirmedThere || !pairings.has(p.requestId)) return;
    end(p, undefined, false);
    news(p, "pair-done");
    const device = ctx.contacts.add({ id: p.other.id, name: p.other.name, publicKey: p.other.publicKey!, url: p.other.url, kind: p.other.kind });
    ctx.tellWindow({ type: "pair:done", requestId: p.requestId, device: ctx.listed(device) });
    ctx.onPaired(device);
  };

  const confirmHere = async (p: Pairing, ok: boolean) => {
    if (!ok) return end(p, "mismatch", true);
    p.confirmedHere = true;
    try {
      await post(p.other.url, routes.pairConfirm, { requestId: p.requestId, ok: true });
    } catch {
      return end(p, "unreachable", false);
    }
    finishIfBoth(p);
  };

  /** A request from another LANDrop must come from the laptop this pairing is with. */
  const fromOther = (request: FastifyRequest, requestId: string): Pairing => {
    const p = pairings.get(requestId);
    if (!p || new URL(p.other.url).hostname !== ctx.addressOf(request)) throw new HttpError(404, "No such pairing");
    return p;
  };

  /** Whether the other laptop still answers, as itself. */
  const answers = async (p: Pairing) => {
    try {
      const res = await fetch(p.other.url + routes.health, { redirect: "error", signal: AbortSignal.timeout(WATCH_MS) });
      return ((await res.json()) as { id?: string }).id === p.other.id;
    } catch {
      return false;
    }
  };
  // A laptop that quit, slept or left the Wi-Fi mid-way ends its pairings here too, rather than leaving someone waiting.
  const watch = setInterval(() => {
    for (const p of pairings.values()) {
      if (p.watching) continue;
      p.watching = true;
      void answers(p).then((ok) => {
        p.watching = false;
        p.missed = ok ? 0 : (p.missed ?? 0) + 1;
        if (p.missed >= 2 && pairings.has(p.requestId)) end(p, "unreachable", false);
      });
    }
  }, WATCH_MS);
  watch.unref();

  // ---------- From this laptop's window ----------

  app.post(routes.pairStart, async (request) => {
    ctx.windowOnly(request);
    // Always just asks for now: the setting to type or compare a code is hidden (settings.tsx). With it back, the
    // default is ctx.contacts.pairMode() again.
    const { deviceId, mode = "ask" } = parse(PairStartRequestSchema, request.body);
    // That laptop already asked and its request waits here (put off with Later): open it rather than asking back.
    const waitingHere = [...pairings.values()].find((p) => p.other.id === deviceId && p.role === "asked" && !p.allowed);
    if (waitingHere) {
      ctx.tellWindow({ type: "pair:incoming", requestId: waitingHere.requestId, name: waitingHere.other.name, mode: waitingHere.mode });
      return { requestId: waitingHere.requestId, incoming: true };
    }
    const other = ctx.heard(deviceId);
    if (!other) throw new HttpError(404, "That device isn't on this Wi-Fi now. Check AirVite is open there.");
    if (other.v < PROTOCOL_VERSION) throw new HttpError(426, OUTDATED);
    const p = begin({ requestId: randomUUID(), role: "asker", mode, other: { id: other.id, name: other.name, url: other.url }, mine: nonce() });
    try {
      await post(other.url, routes.pairIncoming, {
        requestId: p.requestId,
        fromId: self.id,
        name: ctx.selfName(),
        publicKey: self.publicKey,
        v: PROTOCOL_VERSION,
        mode: mode === "ask" ? "compare" : mode,
        ...(mode === "ask" && { ask: true }),
        port: ctx.port(),
      });
    } catch (err) {
      end(p, undefined, false);
      if (err instanceof HttpError && err.statusCode === 426) throw err;
      throw new HttpError(504, "That device didn't answer. Check AirVite is open there and try again.");
    }
    ctx.tellWindow({ type: "pair:waiting", requestId: p.requestId, name: other.name, mode });
    news(p, "pair-asked");
    return { requestId: p.requestId };
  });

  app.post(routes.pairAnswer, async (request, reply) => {
    ctx.windowOnly(request);
    const answer = parse(PairAnswerRequestSchema, request.body);
    const p = pairings.get(answer.requestId);
    if (!p) throw new HttpError(404, "That pairing has ended");

    if (answer.allow !== undefined) {
      if (p.role !== "asked" || p.allowed) throw new HttpError(409, "Already answered");
      if (!answer.allow) {
        news(p, "pair-declined");
        end(p, undefined, true);
        void post(p.other.url, routes.pairCancel, { requestId: p.requestId, reason: "declined" }).catch(() => {});
        return reply.code(204).send();
      }
      p.allowed = true;
      try {
        const reveal = parse(
          PairRevealSchema,
          await post(p.other.url, routes.pairCommit, {
            requestId: p.requestId,
            fromId: self.id,
            name: ctx.selfName(),
            publicKey: self.publicKey,
            commitment: commit(self.publicKey, p.mine),
          }),
        );
        p.theirs = reveal.nonce;
        await post(p.other.url, routes.pairReveal, { requestId: p.requestId, nonce: p.mine });
      } catch {
        end(p, "unreachable", false);
        return reply.code(204).send();
      }
      showCode(p);
      return reply.code(204).send();
    }

    if (!p.ready) throw new HttpError(409, "The digits aren't ready yet");
    if (answer.match !== undefined) {
      if (p.mode !== "compare") throw new HttpError(400, "This pairing types the code");
      await confirmHere(p, answer.match);
      return reply.code(204).send();
    }
    if (answer.digits !== undefined) {
      if (p.mode !== "type" || p.role !== "asked") throw new HttpError(400, "The code is typed on the other device");
      if (p.proving) throw new HttpError(409, "Still checking the last code");
      p.proving = true;
      try {
        await prove(p, Number(answer.digits));
      } finally {
        p.proving = false;
      }
      return reply.code(204).send();
    }
    throw new HttpError(400, "Say whether to allow, whether the digits match, or type them");
  });

  app.post(routes.pairCancel, async (request, reply) => {
    const { requestId, reason } = parse(PairCancelSchema, request.body);
    const p = pairings.get(requestId);
    if (!p) return reply.code(204).send();
    // From this laptop's own window: cancel and tell the other side. From the other laptop: it stopped there.
    const ownWindow = request.headers.authorization?.startsWith("Bearer ");
    if (ownWindow) {
      ctx.windowOnly(request);
      end(p, "cancelled", true);
    } else {
      fromOther(request, requestId);
      end(p, reason ?? "cancelled", false);
    }
    return reply.code(204).send();
  });

  // ---------- From the other LANDrop ----------

  app.post(routes.pairIncoming, async (request, reply) => {
    const start = parse(PairStartSchema, request.body);
    if (start.v < PROTOCOL_VERSION) throw new HttpError(426, OUTDATED);
    if (deviceIdOf(start.publicKey) !== start.fromId) throw new HttpError(400, "That id isn't this key's");
    if ([...pairings.values()].some((p) => p.other.id === start.fromId)) throw new HttpError(409, "Already answering a request from that device");
    // A test build and a real one never pair: the asker's own health answer says which it is.
    const asker = `http://${ctx.addressOf(request)}:${start.port}`;
    if ((await probeHealth(asker, start.fromId, undefined, ctx.test)) === OTHER_BUILD) throw new HttpError(403, OTHER_BUILD);
    begin({
      requestId: start.requestId,
      role: "asked",
      mode: start.ask && start.mode === "compare" ? "ask" : start.mode,
      other: { id: start.fromId, name: start.name, url: asker, publicKey: start.publicKey, kind: start.kind },
      mine: nonce(),
    });
    ctx.tellWindow({ type: "pair:incoming", requestId: start.requestId, name: start.name, mode: pairings.get(start.requestId)!.mode });
    ctx.onIncoming({ requestId: start.requestId, fromId: start.fromId, name: start.name });
    return reply.code(202).send({});
  });

  // The asked laptop allowed: keep its key and commitment, and reveal this side's value.
  app.post(routes.pairCommit, async (request) => {
    const c = parse(PairCommitSchema, request.body);
    const p = fromOther(request, c.requestId);
    if (p.role !== "asker" || p.commitment) throw new HttpError(409, "Out of turn");
    if (c.fromId !== p.other.id || deviceIdOf(c.publicKey) !== c.fromId) {
      end(p, "mismatch", false);
      throw new HttpError(400, "That isn't the device that was asked");
    }
    p.other.publicKey = c.publicKey;
    p.other.name = c.name;
    p.other.kind = c.kind;
    p.commitment = c.commitment;
    return { requestId: p.requestId, nonce: p.mine };
  });

  // The asked laptop reveals its value: it must be the one it committed to before seeing this side's.
  app.post(routes.pairReveal, async (request, reply) => {
    const r = parse(PairRevealSchema, request.body);
    const p = fromOther(request, r.requestId);
    if (p.role !== "asker" || !p.commitment || p.theirs) throw new HttpError(409, "Out of turn");
    if (commit(p.other.publicKey!, r.nonce) !== p.commitment) {
      end(p, "mismatch", true);
      return reply.code(204).send();
    }
    p.theirs = r.nonce;
    showCode(p);
    return reply.code(204).send();
  });

  app.post(routes.pairConfirm, async (request, reply) => {
    const c = parse(PairConfirmSchema, request.body);
    const p = fromOther(request, c.requestId);
    if (!p.ready) throw new HttpError(409, "Out of turn");
    if (!c.ok) {
      end(p, "mismatch", false);
      return reply.code(204).send();
    }
    // Only the other side's word: in type mode this side keeps it only after its own proof check, too.
    p.confirmedThere = true;
    finishIfBoth(p);
    return reply.code(204).send();
  });

  // Type mode, one round of the typing side's proof: this side commits to its own bit before seeing that side's value.
  app.post(routes.pairPasskeyCommit, async (request) => {
    const c = parse(PairPasskeyCommitSchema, request.body);
    const p = fromOther(request, c.requestId);
    if (p.role !== "asker" || !p.proof || p.proof.theirCommitment || c.round !== p.proof.round) throw new HttpError(409, "Out of turn");
    p.proof.theirCommitment = c.commitment;
    p.proof.mine = nonce();
    const bit = bitOf(Number(p.digits), c.round);
    return { commitment: passkeyCommit(p.proof.mine, p.requestId, c.round, self.publicKey, p.other.publicKey!, bit) };
  });

  // The typing side reveals its value: it must match this side's bit, or the code it typed was wrong.
  app.post(routes.pairPasskeyReveal, async (request) => {
    const r = parse(PairPasskeyRevealSchema, request.body);
    const p = fromOther(request, r.requestId);
    if (p.role !== "asker" || !p.proof?.theirCommitment || r.round !== p.proof.round) throw new HttpError(409, "Out of turn");
    const bit = bitOf(Number(p.digits), r.round);
    if (passkeyCommit(r.nonce, p.requestId, r.round, p.other.publicKey!, self.publicKey, bit) !== p.proof.theirCommitment) {
      p.triesLeft--;
      // The typing side hears it in this answer, so it isn't told separately.
      if (p.triesLeft <= 0) end(p, "tries", false);
      else newPasskey(p);
      return { wrong: true, triesLeft: p.triesLeft };
    }
    const mine = p.proof.mine!;
    p.proof = { round: r.round + 1 };
    if (r.round === PASSKEY_ROUNDS - 1) {
      p.confirmedHere = true;
      finishIfBoth(p);
    }
    return { nonce: mine };
  });

  return {
    /** What a window that just opened should be showing: requests waiting for its answer. */
    waiting(): ServerEvent[] {
      return [...pairings.values()]
        .filter((p) => p.role === "asked" && !p.allowed)
        .map((p) => ({ type: "pair:incoming", requestId: p.requestId, name: p.other.name, mode: p.mode }));
    },
    close() {
      clearInterval(watch);
      for (const p of pairings.values()) clearTimeout(p.expires);
      pairings.clear();
    },
  };
}
