// v1 stored disabled switches, so omitting a new switch would silently opt everyone in.
export function migrateSwitches(old: unknown): string[] {
  if (!Array.isArray(old) || !old.every(key => typeof key === "string")) {
    throw new Error("Invalid Provider tools settings");
  }
  return [...old, "anthropic"];
}
