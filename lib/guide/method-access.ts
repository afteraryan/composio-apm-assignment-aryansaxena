/**
 * Whether an alternate method is OAuth, and whose data it reaches (Aryan, 14 December 2026). Many alternate methods
 * (personal tokens, API keys, webhooks) are not OAuth, and some OAuth ones reach only the developer's own account, so a
 * method listed beside the guide's own steps says which. The writer picks the two labels from fixed lists, or writes its
 * own when none fits (lib/guide/schema.ts), so they are kept as text. The guide page shows them as one chip beside the
 * method's name: the first label filled, the second in outline (components/guide/MethodBoxes.tsx).
 */
import { z } from "zod";

export const MethodAccessSchema = z.object({ kind: z.string(), reach: z.string() });
export type MethodAccess = z.infer<typeof MethodAccessSchema>;
