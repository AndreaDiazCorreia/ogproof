import { useEffect, useRef } from "react";
import { useFocusOnActivate } from "../../hooks/useFocus.ts";
import { useRegistration } from "../../hooks/useRegistration.ts";
import { useSigningKey } from "../../hooks/useSigningKey.ts";
import { index } from "../../services.ts";
import { ScreenHead } from "../layout/ScreenHead.tsx";
import { Workspace } from "../layout/Workspace.tsx";
import { EmptyStage } from "../ui/EmptyStage.tsx";
import { FileInput, PHOTO_TYPES } from "../ui/FileInput.tsx";
import { PhotoStage } from "../ui/PhotoStage.tsx";
import { Status } from "../ui/Status.tsx";
import { KeyPanel } from "./KeyPanel.tsx";
import { PendingPanel } from "./PendingPanel.tsx";
import { RegisterIntro } from "./RegisterIntro.tsx";
import { RegistrationPanel } from "./RegistrationPanel.tsx";

export function RegisterScreen({ active }: { readonly active: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const registration = useRegistration();
  const [key, refreshKey] = useSigningKey();
  const { state, preview, publication, pending } = registration;
  const working = state?.status === "working";
  useFocusOnActivate(active, title);

  useEffect(() => {
    // A retried key load may have changed the key panel.
    if (state && state.status !== "working") refreshKey();
  }, [state, refreshKey]);

  const choose = () => picker.current?.click();
  const status =
    state === null
      ? null
      : state.status === "created"
        ? ({ tone: "done", message: "Signed and verified on this device." } as const)
        : { tone: state.status, message: state.message };

  return (
    <section id="screen-register" aria-labelledby="register-title" hidden={!active}>
      <ScreenHead titleRef={title} titleId="register-title" eyebrow="Photo integrity / registration" action="Register">
        Sign a reference for this photo. Nothing is sent until you publish.
      </ScreenHead>

      <Workspace
        bar={<Status id="register-status" tone={status?.tone ?? "idle"} message={status?.message ?? ""} />}
        stage={
          <PhotoStage
            id="register-stage"
            image={preview}
            label="Photo being registered"
            onFile={registration.select}
            empty={
              <EmptyStage
                title={working ? "Reading the photo..." : "Drop the photo to register"}
                message="Your photo stays on this device."
                action={working ? null : { label: "Choose a photo", onClick: choose }}
                formats="JPEG, PNG, still WebP or HEIC"
                focusFallback={title}
              />
            }
          />
        }
        railId="register-rail"
        rail={
          <>
            {state?.status === "created" ? (
              <RegistrationPanel
                registration={state.registration}
                publication={publication}
                canPublish={index !== null}
                onPublish={registration.publish}
                onDownload={registration.download}
              />
            ) : (
              <RegisterIntro />
            )}
            {preview && (
              <button id="register-replace" className="wide" type="button" onClick={choose}>
                Choose another photo
              </button>
            )}
            {pending && (
              <PendingPanel
                state={pending}
                onSend={registration.sendPending}
                onDiscard={registration.discardPending}
              />
            )}
            <KeyPanel view={key} />
            <FileInput ref={picker} id="register-photo" accept={PHOTO_TYPES} onPick={registration.select} />
          </>
        }
      />
    </section>
  );
}
