"use client";

import { useSyncExternalStore } from "react";
import { apply, replay, type Session } from "@/lib/course/session";
import type { Exercise, SessionEvent } from "@/lib/course/types";

const KEY = "git-learner:v1";

export interface Progress {
  /** Finished exercises, with the time of the first finish. */
  done: Record<string, number>;
  /** What was typed in each exercise. Replayed to rebuild the repository. */
  sessions: Record<string, SessionEvent[]>;
  /** How many hints are open in each problem. */
  hints: Record<string, number>;
  /** What was typed into the cheat sheet fields. */
  values: Record<string, string>;
}

const EMPTY: Progress = { done: {}, sessions: {}, hints: {}, values: {} };
const NO_EVENTS: SessionEvent[] = [];
let current: Progress | null = null;
const listeners = new Set<() => void>();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isEvent = (e: unknown): e is SessionEvent =>
  isObject(e) && (typeof e.cmd === "string" || typeof e.editor === "string" || (typeof e.file === "string" && typeof e.text === "string"));

function pick<T>(source: unknown, ok: (v: unknown) => v is T): Record<string, T> {
  if (!isObject(source)) return {};
  return Object.fromEntries(Object.entries(source).filter((e): e is [string, T] => ok(e[1])));
}

function load(): Progress {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!isObject(raw)) return EMPTY;
    const isNumber = (v: unknown): v is number => typeof v === "number";
    return {
      done: pick(raw.done, isNumber),
      sessions: pick(raw.sessions, (v): v is SessionEvent[] => Array.isArray(v) && v.every(isEvent)),
      hints: pick(raw.hints, isNumber),
      values: pick(raw.values, (v): v is string => typeof v === "string"),
    };
  } catch {
    return EMPTY;
  }
}

const read = () => (current ??= load());

function update(next: Progress) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage is full or blocked. The page still works, it just will not remember.
  }
  listeners.forEach((l) => l());
}

/** Another tab changed the saved progress. */
function onStorage(e: StorageEvent) {
  if (e.key !== KEY && e.key !== null) return;
  current = null;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}

export const useProgress = () => useSyncExternalStore(subscribe, read, () => EMPTY);

/* The last session built, so that one more command does not replay them all. */
let cache: { id: string; events: SessionEvent[]; session: Session } | null = null;

export function sessionOf(ex: Exercise, events: SessionEvent[] = NO_EVENTS): Session {
  if (cache?.id === ex.id && cache.events === events) return cache.session;
  let session: Session;
  try {
    session = replay(ex, events);
  } catch {
    session = replay(ex, NO_EVENTS);
  }
  cache = { id: ex.id, events, session };
  return session;
}

/** Run one event, save it, and return the new session. */
export function dispatch(ex: Exercise, event: SessionEvent): Session {
  const p = read();
  const session = apply(ex, sessionOf(ex, p.sessions[ex.id]), event);
  cache = { id: ex.id, events: session.events, session };
  update({
    ...p,
    sessions: { ...p.sessions, [ex.id]: session.events },
    done: session.done && !p.done[ex.id] ? { ...p.done, [ex.id]: Date.now() } : p.done,
  });
  return session;
}

export function undo(ex: Exercise) {
  const p = read();
  update({ ...p, sessions: { ...p.sessions, [ex.id]: (p.sessions[ex.id] ?? NO_EVENTS).slice(0, -1) } });
}

export function restart(ex: Exercise) {
  const p = read();
  const sessions = { ...p.sessions };
  delete sessions[ex.id];
  update({ ...p, sessions });
}

export function openHint(id: string, count: number) {
  const p = read();
  update({ ...p, hints: { ...p.hints, [id]: count } });
}

export const saveValues = (values: Record<string, string>) => update({ ...read(), values });

export const resetAll = () => update(EMPTY);
