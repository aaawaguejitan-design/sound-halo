export type RGB = [number, number, number];

export type VizMode = "bars" | "ring" | "wave";

export type Theme = {
  id: string;
  name: string;
  hi: RGB;
  mid: RGB;
  lo: RGB;
  bg: RGB;
};

export const THEMES: Theme[] = [
  {
    id: "ember",
    name: "余烬",
    hi: [255, 228, 176],
    mid: [255, 154, 46],
    lo: [255, 70, 58],
    bg: [8, 7, 6],
  },
  {
    id: "tide",
    name: "潮汐",
    hi: [214, 255, 244],
    mid: [56, 208, 198],
    lo: [36, 112, 214],
    bg: [5, 9, 13],
  },
  {
    id: "grove",
    name: "新绿",
    hi: [230, 255, 170],
    mid: [78, 214, 112],
    lo: [16, 128, 96],
    bg: [6, 9, 7],
  },
  {
    id: "ink",
    name: "银白",
    hi: [255, 255, 255],
    mid: [198, 208, 218],
    lo: [112, 124, 140],
    bg: [7, 8, 10],
  },
  {
    id: "dawn",
    name: "霞光",
    hi: [255, 226, 196],
    mid: [255, 132, 122],
    lo: [196, 64, 86],
    bg: [12, 7, 8],
  },
];

export const MODES: { id: VizMode; label: string }[] = [
  { id: "bars", label: "条形" },
  { id: "ring", label: "环形" },
  { id: "wave", label: "波形" },
];

export function themeById(id: string): Theme {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}
