import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";

@Entity("collections")
export class RaindropCollection {
  @PrimaryColumn("bigint")
  id!: number;

  @Column("text")
  name!: string;

  @Column("text", { nullable: true })
  description!: string | null;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
