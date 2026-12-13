import type { Metadata } from "next";
import { AutopilotForm } from "@/components/autopilot-form";
import { ProfileForm } from "@/components/profile-form";
import { PageTitle } from "@/components/ui";
import { settingsOf } from "@/lib/portfolio/autopilot";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireUser();
  return (
    <>
      <PageTitle title="Settings" />
      <div className="max-w-lg space-y-9">
        <section>
          <h2 className="mb-2.5 px-1">When something new is found</h2>
          <div className="panel">
            <div className="py-5">
              <AutopilotForm {...settingsOf(user)} />
            </div>
          </div>
        </section>
        <section>
          <h2 className="mb-2.5 px-1">Profile</h2>
          <div className="panel">
            <div className="py-5">
              <ProfileForm user={user} />
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
