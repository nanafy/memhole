export type Lane = { vec: string; fts: string };

export const CONVERSATION_LANE: Lane = { vec: "vec", fts: "fts" };

export const LANES = {
  tool: { vec: "vec_tool", fts: "fts_tool" },
  document: { vec: "vec_doc", fts: "fts_doc" },
} as const satisfies Record<string, Lane>;

export type LaneSource = keyof typeof LANES;

export const isLaneSource = (source: string | null | undefined): source is LaneSource =>
  !!source && Object.hasOwn(LANES, source);

export const laneOf = (source: string | null | undefined): Lane => (isLaneSource(source) ? LANES[source] : CONVERSATION_LANE);

export const ALL_LANES: Lane[] = [CONVERSATION_LANE, ...Object.values(LANES)];
