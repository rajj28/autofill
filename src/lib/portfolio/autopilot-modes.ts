/** Kept apart from autopilot.ts so client components don't pull in the database client. */
export type AutopilotMode = "auto" | "review" | "draft";

export const AUTOPILOT_MODES: { value: AutopilotMode; label: string; blurb: string }[] = [
  {
    value: "auto",
    label: "Let the agent decide",
    blurb: "It adds your strongest new work, a few at a time, and tells you. You can undo any of it.",
  },
  { value: "review", label: "Ask me first", blurb: "Nothing is added until you approve it." },
  {
    value: "draft",
    label: "Don’t touch my website",
    blurb: "Keep finding work, but stop sending changes to the repository.",
  },
];
