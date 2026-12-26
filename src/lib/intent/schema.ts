import { z } from "zod";
import { MAX_PROMPT } from "./command";

export const requestSchema = z.strictObject({
  text: z.string().trim().min(1).max(MAX_PROMPT),
  engine: z.enum(["local", "model"]),
});

export const intentSchema = z.strictObject({
  kind: z.enum(["create","revise","preview","explain"]),
  focus: z.enum(["limits","balance","fees"]).optional(),
  amounts: z.strictObject({
    an: z.string().max(20).optional(),
    binh: z.string().max(20).optional(),
    reserve: z.string().max(20).optional(),
  }),
});
