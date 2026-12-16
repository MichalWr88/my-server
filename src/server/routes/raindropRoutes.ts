import { FastifyError, FastifyPluginAsync } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { RaindropError } from "../../service/raindrop/raindropErrors";
import {
  addCollectionSchema,
  addTagSchema,
  deleteCollectionsSchema,
  editBookmarkSchema,
  editCollectionSchema,
  editTagSchema,
  idParamsSchema,
  readableCollectionParamsSchema,
  searchBookmarksSchema,
  semanticSearchSchema,
  tagParamsSchema,
} from "../../service/raindrop/raindropSchema";
import {
  ALL_COLLECTIONS,
  RaindropService,
} from "../../service/raindrop/raindropService";

export const raindropRoutes: FastifyPluginAsync<{
  service: RaindropService;
}> = async (fastify, { service }) => {
  const server = fastify.withTypeProvider<ZodTypeProvider>();
  const preHandler = [server.authenticate];

  server.setErrorHandler<FastifyError | RaindropError>((error, req, reply) => {
    if (error instanceof RaindropError) {
      return reply
        .code(error.statusCode)
        .send({ message: error.message, details: error.details });
    }
    if (error.statusCode && error.statusCode < 500) return reply.send(error);
    console.error(`${req.method} ${req.url} failed`, error);
    return reply.code(500).send({ message: "Internal server error" });
  });

  server.get("/collections", { preHandler }, () => service.getCollections());

  server.post(
    "/collections",
    { preHandler, schema: { body: addCollectionSchema } },
    async (req, reply) =>
      reply.code(201).send(await service.addCollection(req.body))
  );

  server.patch(
    "/collections/:id",
    {
      preHandler,
      schema: { params: idParamsSchema, body: editCollectionSchema },
    },
    (req) => service.editCollection(req.params.id, req.body)
  );

  server.delete(
    "/collections",
    { preHandler, schema: { body: deleteCollectionsSchema } },
    (req) => service.deleteCollections(req.body.ids)
  );

  server.get("/tags", { preHandler }, () => service.getTags());

  server.post(
    "/tags",
    { preHandler, schema: { body: addTagSchema } },
    async (req, reply) => reply.code(201).send(await service.addTag(req.body))
  );

  server.patch(
    "/tags/:name",
    { preHandler, schema: { params: tagParamsSchema, body: editTagSchema } },
    (req) => service.editTag(req.params.name, req.body)
  );

  server.get(
    "/bookmarks",
    { preHandler, schema: { querystring: searchBookmarksSchema } },
    (req) => service.searchBookmarks(ALL_COLLECTIONS, req.query)
  );

  server.get(
    "/bookmarks/semantic",
    { preHandler, schema: { querystring: semanticSearchSchema } },
    ({ query: { q, limit, collectionId } }) =>
      service.semanticSearch(q, limit, collectionId)
  );

  server.get(
    "/collections/:id/bookmarks",
    {
      preHandler,
      schema: {
        params: readableCollectionParamsSchema,
        querystring: searchBookmarksSchema,
      },
    },
    (req) => service.searchBookmarks(req.params.id, req.query)
  );

  server.patch(
    "/bookmarks/:id",
    { preHandler, schema: { params: idParamsSchema, body: editBookmarkSchema } },
    (req) => service.editBookmark(req.params.id, req.body)
  );
};
