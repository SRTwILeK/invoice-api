// Small JSON helpers: JSON Pointer (RFC 6901), deep walk, deep freeze.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function escapePointerToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function unescapePointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

export function pointerOf(path: readonly (string | number)[]): string {
  return path.map((p) => `/${escapePointerToken(String(p))}`).join("");
}

/** Resolves a local JSON Pointer; returns `undefined` when any token is missing. */
export function resolvePointer(root: Json, pointer: string): Json | undefined {
  if (pointer === "") return root;
  if (!pointer.startsWith("/")) return undefined;
  let current: Json | undefined = root;
  for (const raw of pointer.slice(1).split("/")) {
    const token = unescapePointerToken(raw);
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(token)) return undefined;
      current = current[Number(token)];
    } else if (isObject(current)) {
      if (!Object.hasOwn(current, token)) return undefined;
      current = current[token];
    } else {
      return undefined;
    }
    if (current === undefined) return undefined;
  }
  return current;
}

export interface WalkEntry {
  value: Json;
  path: (string | number)[];
  parentKey: string | number | undefined;
}

/** Depth-first walk over every value, in document order. */
export function* walk(root: Json, path: (string | number)[] = []): Generator<WalkEntry> {
  yield { value: root, path, parentKey: path[path.length - 1] };
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length; i++) yield* walk(root[i] as Json, [...path, i]);
  } else if (isObject(root)) {
    for (const key of Object.keys(root)) yield* walk(root[key] as Json, [...path, key]);
  }
}

export function deepClone<T extends Json>(value: T): T {
  return structuredClone(value);
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
