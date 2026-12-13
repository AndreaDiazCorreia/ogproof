// Words for the photo stage before there is a photo, without the DOM.
import type { QueryState, VerifySource } from "./verify-flow.ts";

export interface EmptyStage {
  readonly title: string;
  readonly message: string;
  /** The one primary action, if any: which file to ask for. */
  readonly action: "photo" | "bundle" | null;
  readonly actionLabel: string;
  readonly formats: string;
}

const PHOTO_FORMATS = "JPEG, PNG or still WebP, same framing as the reference";

export function describeEmptyStage(
  status: QueryState["status"],
  source: VerifySource,
  { canSearch }: { readonly canSearch: boolean },
): EmptyStage {
  const photo = { action: "photo", actionLabel: "Choose a photo", formats: PHOTO_FORMATS } as const;
  // What a search sends is explained beside the reference source, not repeated here.
  const local = "Your photo stays on this device.";
  switch (status) {
    case "locked":
      return {
        title: "Start with a reference bundle",
        message: canSearch
          ? "Import the bundle (JSON) saved when the photo was registered. Then choose the copy to check."
          : "This standalone file has no network access, so it cannot search an index. Import the bundle (JSON) saved when the photo was registered, then choose the copy to check.",
        action: "bundle",
        actionLabel: "Import a bundle",
        formats: "",
      };
    case "working":
    case "searching":
      return { title: "Reading the photo...", message: "", action: null, actionLabel: "", formats: "" };
    case "error":
      return { ...photo, title: "No photo to show", message: "Choose another file." };
    default:
      return { ...photo, title: source === "search" ? "Drop a photo to check" : "Drop the copy to check", message: local };
  }
}
