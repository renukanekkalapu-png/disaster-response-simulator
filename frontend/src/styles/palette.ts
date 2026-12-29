/**
 * Night room palette for SVG, WebGL and animated values. The same names exist as Tailwind colours in index.css;
 * keep the two in step.
 *
 * glow is the one light source: the route, the search wave and the primary action. Other hues only carry status.
 */
export const P = {
  night: "#0C1218",   // room
  well: "#111A22",    // inset areas, sidebar
  glass: "#17212B",   // tiles
  raised: "#263543",  // selected and emphasised surfaces
  line: "#2C3A47",
  ink: "#EAF1F5",
  muted: "#9DB0BD",
  road: "#4A5C6A",
  slate: "#7D93A2",   // ordinary places
  glow: "#7FE0D0",
  glowDim: "#46978C",
  coral: "#F08A6C",   // critical, blocked
  amber: "#F0A95C",   // high, team on a rescue
  gold: "#E8D060",    // medium, current step
  green: "#7CCB8A",   // available, done
  sky: "#85B8E8",     // low, informational
} as const;
