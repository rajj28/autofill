export const WORKSPACE_VIEWS = [
  { id: "overview", path: "/app" },
  { id: "sources", path: "/app/sources" },
  { id: "discoveries", path: "/app/discoveries" },
  { id: "reviews", path: "/app" },
  { id: "portfolio", path: "/app/portfolio" },
  { id: "settings", path: "/app/settings" },
] as const;

export type WorkspaceView = (typeof WORKSPACE_VIEWS)[number]["id"];

export function findWorkspaceView(value: unknown) {
  return WORKSPACE_VIEWS.find(({ id }) => id === value)?.id;
}

export function authPageHref(page: "login" | "signup", { setup, view }: { setup?: string; view?: WorkspaceView } = {}) {
  const query = new URLSearchParams();
  if (setup) query.set("setup", setup);
  if (view) query.set("view", view);
  return query.size ? `/${page}?${query}` : `/${page}`;
}

/** `setup` names a row on the Sources page, so it doubles as the anchor to scroll to. */
export function workspaceHref(view: WorkspaceView, params: Record<string, string> = {}) {
  const { path } = WORKSPACE_VIEWS.find(({ id }) => id === view)!;
  const query = new URLSearchParams(params);
  const anchor = view === "sources" && params.setup ? `#${params.setup}` : "";
  return `${path}${query.size ? `?${query}` : ""}${anchor}`;
}
