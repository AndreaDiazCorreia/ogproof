import { useEffect, useState } from "react";
import { Footer } from "./layout/Footer.tsx";
import { Header } from "./layout/Header.tsx";
import type { Screen } from "./layout/Header.tsx";
import { RegisterScreen } from "./register/RegisterScreen.tsx";
import { VerifyScreen } from "./verify/VerifyScreen.tsx";

const TITLES: Record<Screen, string> = {
  register: "ogproof - register a photo",
  verify: "ogproof - check a photo",
};

/** Both screens stay mounted, so switching keeps the photo and result on each. */
export function App() {
  const [screen, setScreen] = useState<Screen>("register");
  useEffect(() => {
    document.title = TITLES[screen];
  }, [screen]);
  return (
    <>
      <div className="ambient" aria-hidden="true" />
      <div className="page">
        <Header screen={screen} onNavigate={setScreen} />
        <main>
          <VerifyScreen active={screen === "verify"} />
          <RegisterScreen active={screen === "register"} />
        </main>
        <Footer />
      </div>
    </>
  );
}
