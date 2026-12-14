export function Footer() {
  return (
    <footer>
      <details>
        <summary>
          Thresholds calibrated on the team's test photos, not a general accuracy claim. Limits of a result
        </summary>
        <p>
          Matching is perceptual: it allows resizing and recompression, and fine details can be missed. Crops,
          rotation and mirroring are not supported.
        </p>
        <p>
          A result says nothing about who took a photo, when it was captured, whether the reference was edited
          before registration, or whether two files are identical.
        </p>
      </details>
      <div className="foot">
        <span>ogproof / photo integrity</span>
        <span>Photos stay on this device · ML-DSA-44 signatures · OpenTimestamps</span>
      </div>
    </footer>
  );
}
