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

  // Texts as they were before n8n translated them; written once, on first insert.
  @Column("jsonb")
  original!: { title: string; excerpt: string; note: string };

  // NULL means "n8n has to (re)process this bookmark".
  @Column("vector", { length: EMBEDDING_DIMENSIONS, nullable: true, select: false })
  embedding!: number[] | null;

  @Column("text", { name: "embedding_model", nullable: true })
  embeddingModel!: string | null;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
