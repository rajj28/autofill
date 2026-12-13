import type { Metadata } from "next";
import { AuthPage } from "@/components/auth-form";
import { findConnectorSetup } from "@/lib/sources/setup";
import { findWorkspaceView } from "@/lib/workspace";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const params = await searchParams;
  const connector = findConnectorSetup(params.setup);
  return (
    <AuthPage
      mode="signup"
      setup={connector?.id}
      view={findWorkspaceView(params.view)}
      note={connector ? `Then you can connect ${connector.label}.` : undefined}

    />
  );
}
