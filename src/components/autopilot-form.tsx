"use client";

import { updateAutopilotAction } from "@/app/actions";
import { Button, Notice } from "@/components/ui";
import { AUTOPILOT_MODES, type AutopilotMode } from "@/lib/portfolio/autopilot-modes";
import { useActionState, useState } from "react";

export function AutopilotForm({
  mode,
  minSignificance,
  minConfidence,
}: {
  mode: AutopilotMode;
  minSignificance: number;
  minConfidence: number;
}) {
  const [selected, setSelected] = useState<AutopilotMode>(mode);
  const [state, action, pending] = useActionState(
    async (_prev: { error?: string; ok?: boolean } | null, formData: FormData) => updateAutopilotAction(formData),
    null
  );

  return (
    <form action={action} className="space-y-4">
      <div className="space-y-2.5">
        {AUTOPILOT_MODES.map((option) => (
          <label key={option.value} className="flex gap-2.5">
            <input
              type="radio"
              name="autopilotMode"
              value={option.value}
              checked={selected === option.value}
              onChange={() => setSelected(option.value)}
              className="mt-1.5 self-start"
            />
            <span>
              {option.label}
              <span className="block text-sm text-soft">{option.blurb}</span>
            </span>
          </label>
        ))}
      </div>

      <details className="text-sm" hidden={selected !== "auto"}>
        <summary className="w-fit text-soft">How strong is a strong match?</summary>
        <p className="mt-2 text-soft">Each item is scored out of 100. Both scores must reach these numbers.</p>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <label>
            Worth showing
            <input type="number" name="minSignificance" min={0} max={100} defaultValue={minSignificance} className="input" />
          </label>
          <label>
            Confidence
            <input type="number" name="minConfidence" min={0} max={100} defaultValue={minConfidence} className="input" />
          </label>
        </div>
      </details>

      {state?.error ? <Notice tone="bad">{state.error}</Notice> : null}
      {state?.ok ? <Notice>Saved.</Notice> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
