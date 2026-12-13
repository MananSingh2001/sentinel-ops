import type { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

/**
 * Convert a Zod schema to a self-contained JSON Schema object suitable for
 * Ollama `format` and Gemini `responseJsonSchema`.
 */
export function zodSchemaToCleanJsonSchema(
  schema: z.ZodTypeAny,
): Record<string, unknown> {
  const raw = zodToJsonSchema(schema, {
    $refStrategy: "none",
    target: "jsonSchema7",
  }) as Record<string, unknown>;

  const cleaned: Record<string, unknown> = { ...raw };
  delete cleaned.$schema;
  return cleaned;
}
