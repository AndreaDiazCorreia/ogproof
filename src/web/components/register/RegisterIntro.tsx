/** Shown until a photo is registered, like the reference panel on the Check screen. */
export function RegisterIntro() {
  return (
    <div id="register-intro" className="panel">
      <h2>Registration</h2>
      <ol className="steps">
        <li>
          <strong>Choose a photo.</strong> It stays on this device.
        </li>
        <li>
          <strong>Sign a reference.</strong> Fingerprints of 64 regions, signed with this browser's key.
        </li>
        <li>
          <strong>Publish to the index.</strong> Only the signed manifest is sent, and the server requests a
          Bitcoin timestamp for it.
        </li>
      </ol>
    </div>
  );
}
