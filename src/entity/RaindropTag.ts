import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";

@Entity("tags")
export class RaindropTag {
  @PrimaryColumn("text")
  name!: string;

  @Column("text", { nullable: true })
  description!: string | null;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
