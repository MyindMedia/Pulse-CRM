import { CRITICAL_BOOT_CSS, HUD_BOOT_SCRIPT } from "./boot-script";
import { SignInClient } from "./sign-in-client";

export default function SignInPage() {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CRITICAL_BOOT_CSS }} />
      <script dangerouslySetInnerHTML={{ __html: HUD_BOOT_SCRIPT }} />
      <SignInClient />
    </>
  );
}

