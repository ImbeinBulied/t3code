import type { M, Msg } from "gt-react";

export type MessageResolver = M;

/** `T` as a constant table holds it: its `label` is still a `msg()` message for `m()` to resolve. */
export type Unresolved<T> = T extends unknown
  ? Omit<T, "label"> & { readonly label: string | Msg }
  : never;

function flattenMsg(message: unknown): string {
  if (typeof message === "string") return message;
  if (message !== null && typeof message === "object" && "tree" in message) {
    const { tree, values } = message as {
      tree: ReadonlyArray<unknown>;
      values?: Record<string, unknown>;
    };
    if (Array.isArray(tree)) {
      return tree
        .map((part) =>
          Array.isArray(part) ? String(values?.[String(part[0])] ?? "") : String(part),
        )
        .join("");
    }
  }
  return String(message);
}

/**
 * Resolves a `msg()` message outside React. GT v12 removed the standalone
 * translator, so this falls back to the English source text; components use
 * `useMessages()` so they re-render on a switch.
 */
export const m = ((message: unknown, values?: Record<string, unknown>) => {
  const text = flattenMsg(message);
  if (values === undefined) return text;
  return text.replace(/\{(\w+)\}/g, (_match, key: string) =>
    key in values ? String(values[key]) : `{${key}}`,
  );
}) as M;
