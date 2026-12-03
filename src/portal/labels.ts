/** Every user-visible string the portal components show, by key. */
export const defaultLabels: Record<string, string> = {
  signOut: "Sign out",
};

/** The default labels with `overrides` applied. Unknown keys are kept. */
export function mergeLabels(
  overrides?: Record<string, string>,
): Record<string, string> {
  const merged = { ...defaultLabels };
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (typeof value === "string") merged[key] = value;
    }
  }
  return merged;
}
