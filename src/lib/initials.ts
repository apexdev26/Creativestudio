/** Up to two uppercase initials from a name ("Complete Homecare Inc" → "CH"); "?" when empty. Server- and client-safe. */
export function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join("") || "?";
}
