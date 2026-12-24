export type Ink = { id: string; name: string; hex: string };

/** Common risograph drums. Hex values are screen approximations of the inks. */
export const INKS: Ink[] = [
  { id: "black", name: "Black", hex: "#1f1f1f" },
  { id: "blue", name: "Blue", hex: "#0078bf" },
  { id: "medium-blue", name: "Medium Blue", hex: "#3255a4" },
  { id: "federal-blue", name: "Federal Blue", hex: "#3d5588" },
  { id: "teal", name: "Teal", hex: "#00838a" },
  { id: "green", name: "Green", hex: "#00a95c" },
  { id: "yellow", name: "Yellow", hex: "#ffe800" },
  { id: "orange", name: "Orange", hex: "#ff6c2f" },
  { id: "bright-red", name: "Bright Red", hex: "#f15060" },
  { id: "fluorescent-pink", name: "Fluorescent Pink", hex: "#ff48b0" },
  { id: "burgundy", name: "Burgundy", hex: "#914e72" },
  { id: "purple", name: "Purple", hex: "#765ba7" },
];

export const PAPERS = [
  { id: "white", name: "White", hex: "#f7f7f5" },
  { id: "natural", name: "Natural", hex: "#f0e9da" },
  { id: "grey", name: "Light grey", hex: "#d9dbdc" },
];

export const inkById = (id: string): Ink => INKS.find((ink) => ink.id === id) ?? INKS[0];
export const paperById = (id: string) => PAPERS.find((paper) => paper.id === id) ?? PAPERS[0];
