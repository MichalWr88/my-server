import { z } from "zod";

// Raindrop's system collections are 0 (all), -1 (unsorted) and -99 (trash).
// Writes accept positive ids only, so none of them can be edited or deleted.
const writableId = z.number().int().positive().safe();

const name = z.string().trim().min(1);
const description = z.string().trim().nullable();

const atLeastOneField = (value: object) => Object.keys(value).length > 0;
const emptyPatch = { message: "Provide at least one field to change" };

export const idParamsSchema = z.object({
  id: z.coerce.number().pipe(writableId),
});

export const addCollectionSchema = z.object({
  name,
  description: description.optional(),
  parentId: writableId.optional(),
});
export type AddCollectionInput = z.infer<typeof addCollectionSchema>;

export const editCollectionSchema = z
  .object({ name, description })
  .partial()
  .refine(atLeastOneField, emptyPatch);
export type EditCollectionInput = z.infer<typeof editCollectionSchema>;

export const deleteCollectionsSchema = z.object({
  ids: z.array(writableId).min(1),
});

export const tagParamsSchema = z.object({ name: z.string().min(1) });

export const addTagSchema = z.object({
  name,
  description: description.optional(),
});
export type AddTagInput = z.infer<typeof addTagSchema>;

export const editTagSchema = z
  .object({ name, description })
  .partial()
  .refine(atLeastOneField, emptyPatch);
export type EditTagInput = z.infer<typeof editTagSchema>;

// Reading also accepts the system collections.
export const readableCollectionParamsSchema = z.object({
  id: z.coerce.number().int().safe(),
});

export const searchBookmarksSchema = z.object({
  search: z.string().optional(),
  page: z.coerce.number().int().min(0).default(0),
  perpage: z.coerce.number().int().min(1).max(50).default(25),
});

export const editBookmarkSchema = z
  .object({
    title: z.string().trim().min(1).max(1000),
    excerpt: z.string().max(10000),
    note: z.string().max(10000),
    link: z.string().url(),
    tags: z.array(name),
    collectionId: writableId,
  })
  .partial()
  .refine(atLeastOneField, emptyPatch);
export type EditBookmarkInput = z.infer<typeof editBookmarkSchema>;

export const semanticSearchSchema = z.object({
  q: z.string().trim().min(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  collectionId: z.coerce.number().int().safe().optional(),
});
