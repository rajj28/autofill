import { permanentRedirect } from "next/navigation";

/** The review queue is the workspace home now; keep old links working. */
export default function ReviewsPage() {
  permanentRedirect("/app");
}
