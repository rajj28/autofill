"use client";

import Image from "next/image";
import { useActionState } from "react";
import { importLinkedInCookiesAction } from "@/app/actions";
import { Button, Notice } from "@/components/ui";

type ImportState = { error?: string; ok?: boolean; displayName?: string | null; cookieCount?: number } | null;

const COOKIE_EDITOR_URL = "https://chromewebstore.google.com/detail/cookie-editor/hlkenndednhfkekhgcdicdfddnkalmdm";

const PICTURES = [
  { src: "/connectors/guide/step-1.png", width: 640, height: 199, alt: "Cookie-Editor in the Chrome Web Store, with Add to Chrome highlighted." },
  { src: "/connectors/guide/step2.png", width: 640, height: 275, alt: "The browser extensions menu, with Cookie-Editor highlighted." },
  { src: "/connectors/guide/step3.png", width: 640, height: 303, alt: "Cookie-Editor asking for permission, with This site highlighted." },
  { src: "/connectors/guide/step4.png", width: 640, height: 347, alt: "The browser permission prompt, with Allow highlighted." },
  { src: "/connectors/guide/step5.png", width: 640, height: 459, alt: "The Cookie-Editor popup, with Export and JSON highlighted." },
];

export function LinkedInCookieConnect() {
  const [state, action, pending] = useActionState(
    async (_prev: ImportState, formData: FormData) => importLinkedInCookiesAction(formData),
    null
  );

  return (
    <form action={action} className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Install{" "}
          <a href={COOKIE_EDITOR_URL} target="_blank" rel="noreferrer" className="link">
            Cookie-Editor
          </a>{" "}
          in the browser you use for LinkedIn.
        </li>
        <li>
          Open{" "}
          <a href="https://www.linkedin.com/feed/" target="_blank" rel="noreferrer" className="link">
            LinkedIn
          </a>{" "}
          and click the Cookie-Editor icon. Choose “This site”, then “Allow”.
        </li>
        <li>Click “Export”, then “JSON”. That copies it.</li>
        <li>Paste it here.</li>
      </ol>
      <details className="text-sm">
        <summary className="w-fit text-soft">Show pictures</summary>
        <div className="mt-3 max-w-md space-y-4">
          {PICTURES.map(({ alt, ...picture }) => (
            <Image key={picture.src} {...picture} alt={alt} sizes="448px" className="h-auto w-full rounded-xl border border-line" />
          ))}
        </div>
      </details>
      <label className="block max-w-md text-sm">
        Copied JSON
        <textarea
          key={state?.ok ? `saved-${state.cookieCount}` : "cookie-export"}
          name="cookies"
          required
          rows={3}
          spellCheck={false}
          autoComplete="off"
          className="input font-mono text-xs"
        />
        <span className="mt-1 block text-[13px] text-soft">
          Treat this like a password. It’s stored encrypted, used only to read your profile and posts, and deleted when
          you disconnect.
        </span>
      </label>
      {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
      {state?.ok ? <Notice>Connected{state.displayName ? ` as ${state.displayName}` : ""}. Reading your profile now.</Notice> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Connecting…" : "Connect"}
      </Button>
    </form>
  );
}
