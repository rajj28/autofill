import type { Metadata } from "next";
import { AuthPage } from "@/components/auth-form";
import { findConnectorSetup } from "@/lib/sources/setup";
import { findWorkspaceView } from "@/lib/workspace";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const connector = findConnectorSetup(params.setup);
  return (
    <AuthPage
      mode="login"
      setup={connector?.id}
      view={findWorkspaceView(params.view)}
      note={connector ? `Then you can connect ${connector.label}.` : undefined}
      error={params.error ? "Sign-in didn’t work. Check your details and try again." : undefined}
    />
  );
}
