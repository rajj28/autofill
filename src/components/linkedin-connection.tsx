"use client";

import { disconnectLinkedInAction } from "@/app/actions";
import { Button } from "@/components/ui";
import { useTransition } from "react";

export function LinkedInDisconnect() {
  const [pending, start] = useTransition();
  return (
    <Button type="button" variant="danger" disabled={pending} onClick={() => start(async () => void (await disconnectLinkedInAction()))}>
      Disconnect
    </Button>
  );
}
