import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { DecodedImage } from "#engine";
import { useDropTarget } from "../../hooks/useDropTarget.ts";
import { cssVars } from "./css-vars.ts";
import { clearPhoto, paintPhoto } from "./paint-photo.ts";

interface PhotoStageProps {
  readonly id: string;
  readonly image: DecodedImage | null;
  /** Accessible name of the drawn photo. */
  readonly label: string;
  readonly onFile: (file: File) => void;
  /** Shown while there is no photo, or when drawing it failed. */
  readonly empty: ReactNode;
  readonly onPaintError?: (message: string) => void;
  /** Drawn over the photo, positioned in percent of it. */
  readonly children?: ReactNode;
}

/**
 * The stage has its final size before there is a photo, so nothing jumps. A file
 * can be dropped onto it. The preview is drawn from memory on the device.
 */
export function PhotoStage({ id, image, label, onFile, empty, onPaintError, children }: PhotoStageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dragging = useDropTarget(stage, onFile);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const reportError = useEffectEvent((message: string) => onPaintError?.(message));

  useLayoutEffect(() => {
    const target = canvas.current;
    if (!target) return;
    if (!image) {
      clearPhoto(target);
      return setSize(null);
    }
    try {
      setSize(paintPhoto(target, image));
    } catch (error) {
      console.error(error);
      clearPhoto(target);
      setSize(null);
      reportError(error instanceof Error ? error.message : "Display failed.");
    }
  }, [image]);

  return (
    <div id={id} ref={stage} className="stage" data-dragging={dragging}>
      {!size && empty}
      {/* The stylesheet fits the frame inside the stage from these, at the canvas's shape. */}
      <div
        className="frame"
        hidden={!size}
        style={size ? cssVars({ "--ratio": String(size.width / size.height), "--natural": `${size.width}px` }) : undefined}
      >
        <canvas ref={canvas} width={0} height={0} role="img" aria-label={label} />
        {size && children}
      </div>
    </div>
  );
}
