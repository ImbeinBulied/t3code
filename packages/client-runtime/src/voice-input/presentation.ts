import type { VoiceInputState } from "./controller.ts";
import { msg } from "gt-i18n";

function fallbackLabel(message: unknown): string {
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

export type VoiceComposerPresentation = {
  readonly leadingAction: "cancel" | null;
  readonly trailingAction: "mic" | "confirm";
  readonly showsSend: boolean;
  readonly statusKind: "active" | "error" | null;
  readonly statusLabel: string | null;
  readonly confirmationEnabled: boolean;
};

export function resolveVoiceComposerPresentation(
  state: VoiceInputState,
  elapsedSeconds: number,
): VoiceComposerPresentation {
  switch (state.phase) {
    case "idle":
      return {
        leadingAction: null,
        trailingAction: "mic",
        showsSend: true,
        statusKind: null,
        statusLabel: null,
        confirmationEnabled: false,
      };
    case "error":
      return {
        leadingAction: null,
        trailingAction: "mic",
        showsSend: true,
        statusKind: "error",
        statusLabel: state.error,
        confirmationEnabled: false,
      };
    case "preparing":
      return {
        leadingAction: "cancel",
        trailingAction: "confirm",
        showsSend: false,
        statusKind: "active",
        statusLabel: fallbackLabel(msg("Preparing")),
        confirmationEnabled: false,
      };
    case "recording": {
      const seconds = Math.max(0, Math.floor(elapsedSeconds));
      return {
        leadingAction: "cancel",
        trailingAction: "confirm",
        showsSend: false,
        statusKind: "active",
        statusLabel: fallbackLabel(
          msg`Recording ${{
            time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
          }}`,
        ),
        confirmationEnabled: true,
      };
    }
    case "transcribing":
    case "post-processing":
      return {
        leadingAction: "cancel",
        trailingAction: "confirm",
        showsSend: false,
        statusKind: "active",
        statusLabel: fallbackLabel(msg("Transcribing")),
        confirmationEnabled: false,
      };
  }
}
