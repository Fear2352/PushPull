import { z } from "zod";

/**
 * Lookup tables — fixed reference data consumed via the top-level
 * lookup endpoints (`/muscles`, `/muscle-groups`, `/categories`,
 * `/block-types`, `/visibility-types`).
 */

// Embedded muscle_group snippet on each atomic muscle row. Drives
// the "[Group]" chip in the stats table + the grouped selector header
// in the exercise muscle picker.
export const MuscleGroupSnippetSchema = z.object({
  id: z.number(),
  name: z.string(),
  display_name: z.string(),
  svg_region_id: z.string().nullable(),
});
export type MuscleGroupSnippet = z.infer<typeof MuscleGroupSnippetSchema>;

export const MuscleGroupSchema = z.object({
  id: z.number(),
  name: z.string(),
  latin_name: z.string(),
  display_name: z.string(),
  svg_region_id: z.string().nullable(),
  sort_order: z.number(),
});
export type MuscleGroup = z.infer<typeof MuscleGroupSchema>;

export const MuscleSchema = z.object({
  id: z.number(),
  name: z.string(),
  latin_name: z.string(),
  display_name: z.string(),
  sort_order: z.number(),
  muscle_group_id: z.number(),
  muscle_group: MuscleGroupSnippetSchema.optional(),
});
export type Muscle = z.infer<typeof MuscleSchema>;

export const CategorySchema = z.object({
  id: z.number(),
  name: z.string(),
});
export type Category = z.infer<typeof CategorySchema>;

export const BlockTypeSchema = z.object({
  id: z.number(),
  name: z.string(),
  is_default: z.boolean(),
});
export type BlockType = z.infer<typeof BlockTypeSchema>;

export const VisibilityTypeSchema = z.object({
  id: z.number(),
  name: z.string(),
});
export type VisibilityType = z.infer<typeof VisibilityTypeSchema>;

// ── Response envelopes ──────────────────────────────────────────────────
// All five lookup endpoints return `{ data: T[] }`.

export const MusclesResponseSchema = z.object({ data: z.array(MuscleSchema) });
export const MuscleGroupsResponseSchema = z.object({
  data: z.array(MuscleGroupSchema),
});
export const CategoriesResponseSchema = z.object({
  data: z.array(CategorySchema),
});
export const BlockTypesResponseSchema = z.object({
  data: z.array(BlockTypeSchema),
});
export const VisibilityTypesResponseSchema = z.object({
  data: z.array(VisibilityTypeSchema),
});
