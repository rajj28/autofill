import { SOURCE_CATALOG } from "./catalog";

/** Every row on the Sources page that a link can open with `?setup=`. */
const CONNECTORS = [
  { id: "website", label: "your website" },
  ...SOURCE_CATALOG.filter(({ live, publish }) => live || publish).map(({ type, name }) => ({ id: type as string, label: name })),
];

export function findConnectorSetup(setup: unknown) {
  const id = setup === "portfolio" ? "website" : setup;
  return CONNECTORS.find((connector) => connector.id === id);
}
