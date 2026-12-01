import { createEnv } from "@patchsmith/env";
import * as z from "zod";

export const env = createEnv({
  schema: {
    MCP_FUNCTION_MAX_DURATION: z.coerce
      .number()
      .int()
      .min(1)
      .max(1800)
      .optional(),
    VERCEL_DEPLOYMENT_ID: z.string().optional(),
    VERCEL_ENV: z.string().optional(),
    VERCEL_SKEW_PROTECTION_ENABLED: z.string().optional(),
  },
  scope: "web",
});
