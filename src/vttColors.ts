/**
 * A colour as `#rrggbb`.
 *
 * The Universal VTT format writes eight digits as `aarrggbb` - the alpha
 * FIRST - so the colour is the LAST six of them: "ffffbe50" is an opaque
 * warm gold (#FFBE50), not a pale yellow. Six digits are taken as they are,
 * and three are doubled up.
 */
export function normalizeHexColor(color: string | undefined): string {
  const value = (color ?? "").trim();
  const match = value.match(/^#?([A-Fa-f0-9]{3}|[A-Fa-f0-9]{6}|[A-Fa-f0-9]{8})$/);
  if (!match) {
    return "#000000";
  }

  let hex = match[1];
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((channel) => channel + channel)
      .join("");
  } else if (hex.length === 8) {
    hex = hex.slice(2);
  }

  return `#${hex.toUpperCase()}`;
}
