// Client-safe display constants (no server imports).

export const RUBRIC_DIMS: ReadonlyArray<readonly [string, string]> = [
  ["relevance", "Relevance"],
  ["constraint_handling", "Constraint"],
  ["evidence_grounding", "Evidence"],
  ["reasoning_transparency", "Reasoning"],
  ["hallucination_resistance", "Hallucination"],
];

export const MAX_TOTAL = RUBRIC_DIMS.length * 2; // 10

// Shared chart palette (light theme, violet design system).
export const CHART = {
  primary: "#7C3AED",
  primaryDeep: "#2E1065",
  border: "#E7E0F2",
  surface: "#FBF9FF",
  text: "#3B3646",
  muted: "#79738A",
} as const;

// Node-type colors for the knowledge subgraph (the 6 ontology node types).
// Violet-anchored but hue-separated so the six types stay distinguishable.
export const NODE_COLORS: Record<string, string> = {
  Character: "#7C3AED",
  House: "#B18AF5",
  Location: "#3B82C4",
  Title: "#9333EA",
  Group: "#DB6FB0",
  Event: "#E08C3E",
};
export const DEFAULT_NODE_COLOR = "#A8A0BC";
