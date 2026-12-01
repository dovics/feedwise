import { mixOver, shiftLightness } from "@/lib/themes/contrast";

export type PaletteKind = "dark" | "light";

export interface Palette {
  id: string;
  name: string;
  family: string;
  kind: PaletteKind;
  background: string;
  surface: string;
  border: string;
  borderSubtle: string;
  foreground: string;
  accent: string;
  accentHover: string;
  onAccent: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  purple: string;
  cyan: string;
}

type PaletteLiteral = Omit<Palette, "borderSubtle" | "accentHover">;

/** Fills the two fields that are always derived from a palette's own values. */
function withDerived(palette: PaletteLiteral): Palette {
  return {
    ...palette,
    borderSubtle: mixOver(palette.border, palette.surface, 0.6),
    accentHover: shiftLightness(palette.accent, palette.kind === "dark" ? 0.12 : -0.12),
  };
}

const PALETTE_LITERALS: readonly PaletteLiteral[] = [
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    family: "Gruvbox",
    kind: "dark",
    background: "#282828",
    surface: "#3c3836",
    border: "#504945",
    foreground: "#ebdbb2",
    accent: "#83a598",
    onAccent: "#1a1a1a",
    red: "#fb4934",
    green: "#b8bb26",
    yellow: "#fabd2f",
    blue: "#83a598",
    purple: "#d3869b",
    cyan: "#8ec07c",
  },
  {
    id: "gruvbox-light",
    name: "Gruvbox Light",
    family: "Gruvbox",
    kind: "light",
    background: "#fbf1c7",
    surface: "#ebdbb2",
    border: "#d5c4a1",
    foreground: "#3c3836",
    accent: "#076678",
    onAccent: "#f8f8f2",
    red: "#9d0006",
    green: "#79740e",
    yellow: "#b57614",
    blue: "#076678",
    purple: "#8f3f71",
    cyan: "#427b58",
  },
  {
    id: "nord",
    name: "Nord",
    family: "Nord",
    kind: "dark",
    background: "#2e3440",
    surface: "#3b4252",
    border: "#4c566a",
    foreground: "#d8dee9",
    accent: "#88c0d0",
    onAccent: "#1a1a1a",
    red: "#bf616a",
    green: "#a3be8c",
    yellow: "#ebcb8b",
    blue: "#81a1c1",
    purple: "#b48ead",
    cyan: "#88c0d0",
  },
  {
    id: "nord-light",
    name: "Nord Light",
    family: "Nord",
    kind: "light",
    background: "#eceff4",
    surface: "#e5e9f0",
    border: "#d8dee9",
    foreground: "#2e3440",
    accent: "#4c6a92",
    onAccent: "#f8f8f2",
    red: "#bf616a",
    green: "#5a8a4f",
    yellow: "#a68b2f",
    blue: "#4c6a92",
    purple: "#9a6b8f",
    cyan: "#2f8f9d",
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    family: "Tokyo Night",
    kind: "dark",
    background: "#1a1b26",
    surface: "#24283b",
    border: "#3b4261",
    foreground: "#c0caf5",
    accent: "#7aa2f7",
    onAccent: "#1a1a1a",
    red: "#f7768e",
    green: "#9ece6a",
    yellow: "#e0af68",
    blue: "#7aa2f7",
    purple: "#bb9af7",
    cyan: "#7dcfff",
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    family: "Catppuccin",
    kind: "dark",
    background: "#1e1e2e",
    surface: "#313244",
    border: "#45475a",
    foreground: "#cdd6f4",
    accent: "#cba6f7",
    onAccent: "#1a1a1a",
    red: "#f38ba8",
    green: "#a6e3a1",
    yellow: "#f9e2af",
    blue: "#89b4fa",
    purple: "#cba6f7",
    cyan: "#94e2d5",
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    family: "Catppuccin",
    kind: "light",
    background: "#eff1f5",
    surface: "#e6e9ef",
    border: "#ccd0da",
    foreground: "#4c4f69",
    accent: "#1e5ad4",
    onAccent: "#f8f8f2",
    red: "#d20f39",
    green: "#40a02b",
    yellow: "#df8e1d",
    blue: "#1e66f5",
    purple: "#8839ef",
    cyan: "#179299",
  },
  {
    id: "dracula",
    name: "Dracula",
    family: "Dracula",
    kind: "dark",
    background: "#282a36",
    surface: "#44475a",
    border: "#6272a4",
    foreground: "#f8f8f2",
    accent: "#bd93f9",
    onAccent: "#1a1a1a",
    red: "#ff5555",
    green: "#50fa7b",
    yellow: "#f1fa8c",
    blue: "#8be9fd",
    purple: "#bd93f9",
    cyan: "#8be9fd",
  },
  {
    id: "solarized-dark",
    name: "Solarized Dark",
    family: "Solarized",
    kind: "dark",
    background: "#002b36",
    surface: "#073642",
    border: "#586e75",
    foreground: "#93a1a1",
    accent: "#2aa198",
    onAccent: "#1a1a1a",
    red: "#dc322f",
    green: "#859900",
    yellow: "#b58900",
    blue: "#268bd2",
    purple: "#d33682",
    cyan: "#2aa198",
  },
  {
    id: "solarized-light",
    name: "Solarized Light",
    family: "Solarized",
    kind: "light",
    background: "#fdf6e3",
    surface: "#eee8d5",
    border: "#93a1a1",
    foreground: "#586e75",
    accent: "#17556f",
    onAccent: "#f8f8f2",
    red: "#dc322f",
    green: "#859900",
    yellow: "#b58900",
    blue: "#268bd2",
    purple: "#d33682",
    cyan: "#2aa198",
  },
  {
    id: "one-dark",
    name: "One Dark",
    family: "One Dark",
    kind: "dark",
    background: "#282c34",
    surface: "#2c313a",
    border: "#3e4451",
    foreground: "#abb2bf",
    accent: "#61afef",
    onAccent: "#1a1a1a",
    red: "#e06c75",
    green: "#98c379",
    yellow: "#e5c07b",
    blue: "#61afef",
    purple: "#c678dd",
    cyan: "#56b6c2",
  },
];

export const PALETTES: readonly Palette[] = PALETTE_LITERALS.map(withDerived);

export const DEFAULT_PALETTE_ID = "gruvbox-dark";

const PALETTE_BY_ID = new Map(PALETTES.map((palette) => [palette.id, palette]));

export function getPalette(id: string | undefined): Palette {
  return PALETTE_BY_ID.get(id ?? "") ?? PALETTE_BY_ID.get(DEFAULT_PALETTE_ID)!;
}
