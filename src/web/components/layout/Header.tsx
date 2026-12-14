export type Screen = "verify" | "register";

const OTHER: Record<Screen, { readonly screen: Screen; readonly label: string }> = {
  verify: { screen: "register", label: "Register a photo" },
  register: { screen: "verify", label: "Check a photo" },
};

interface HeaderProps {
  readonly screen: Screen;
  readonly onNavigate: (screen: Screen) => void;
}

/** Only the way to the other screen is offered; the heading names this one. */
export function Header({ screen, onNavigate }: HeaderProps) {
  const other = OTHER[screen];
  return (
    <header>
      <div className="brand">
        <span className="mark" aria-hidden="true" />
        ogproof
      </div>
      <p className="tagline">
        See which parts of a photo differ from its registered reference, with a signed record anyone can verify.
      </p>
      <nav aria-label="Screens">
        <button id={`tab-${other.screen}`} type="button" onClick={() => onNavigate(other.screen)}>
          {other.label}
        </button>
      </nav>
    </header>
  );
}
