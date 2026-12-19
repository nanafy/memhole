import { z } from "zod";

export const selection = z.object({
  minutes: z.number().int().min(1).optional().describe("List the parts of this chat from the last this many minutes. Deletes nothing."),
  about: z.array(z.string()).optional().describe("List the parts of this chat that hold one of these words or phrases. Deletes nothing."),
  parts: z.array(z.string()).min(1).optional().describe("Ids from that list: forget only these parts of this chat, and keep it open."),
}).strict();
