import {
  Column,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from "typeorm";

// Output size of bge-m3, the Ollama model n8n uses for both bookmarks and queries.
export const EMBEDDING_DIMENSIONS = 1024;

@Entity("bookmarks")
export class RaindropBookmark {
  @PrimaryColumn("bigint")
  id!: number;

  @Index("bookmarks_collection_id_idx")
  @Column("bigint", { name: "collection_id" })
  collectionId!: number;

  @Column("text")
  title!: string;

  @Column("text", { default: "" })
  excerpt!: string;

  @Column("text", { default: "" })
  note!: string;

  @Column("text")
  link!: string;

  // The last texts a person wrote, per field; title, excerpt and note hold the translation.
  @Column("jsonb")
  original!: { title: string; excerpt: string; note: string };

  // NULL means "n8n has to translate this bookmark".
  @Column("timestamptz", { name: "translated_at", nullable: true })
  translatedAt!: Date | null;

  // NULL means "n8n has to compute the vector".
  @Column("vector", { length: EMBEDDING_DIMENSIONS, nullable: true, select: false })
  embedding!: number[] | null;

  @Column("text", { name: "embedding_model", nullable: true })
  embeddingModel!: string | null;

  // Set when the bookmark is gone from Raindrop. The row stays, because it holds the originals.
  @Column("timestamptz", { name: "missing_since", nullable: true })
  missingSince!: Date | null;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
