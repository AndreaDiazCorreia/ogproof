import type { Ref } from "react";

interface FileInputProps {
  readonly ref: Ref<HTMLInputElement>;
  readonly id: string;
  readonly accept: string;
  readonly disabled?: boolean;
  readonly onPick: (file: File) => void;
}

export const PHOTO_TYPES = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
export const BUNDLE_TYPES = "application/json,.json";

/** A hidden picker opened by other buttons. */
export function FileInput({ ref, id, accept, disabled, onPick }: FileInputProps) {
  return (
    <input
      ref={ref}
      id={id}
      type="file"
      accept={accept}
      disabled={disabled}
      hidden
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        // Release the selection at once, so the same file can be chosen again.
        event.currentTarget.value = "";
        if (file) onPick(file);
      }}
    />
  );
}
