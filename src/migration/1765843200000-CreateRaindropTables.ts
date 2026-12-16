import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateRaindropTables1765843200000 implements MigrationInterface {
  name = "CreateRaindropTables1765843200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE collections (
        id bigint PRIMARY KEY,
        name text NOT NULL,
        description text,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`
      CREATE TABLE tags (
        name text PRIMARY KEY,
        description text,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    // No foreign key on collection_id: Raindrop's "Unsorted" has id -1 and no row here.
    await queryRunner.query(`
      CREATE TABLE bookmarks (
        id bigint PRIMARY KEY,
        collection_id bigint NOT NULL,
        title text NOT NULL,
        excerpt text NOT NULL DEFAULT '',
        note text NOT NULL DEFAULT '',
        link text NOT NULL,
        original jsonb NOT NULL,
        translated_at timestamptz,
        embedding vector(1024),
        embedding_model text,
        missing_since timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(
      `CREATE INDEX bookmarks_collection_id_idx ON bookmarks (collection_id)`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE bookmarks`);
    await queryRunner.query(`DROP TABLE tags`);
    await queryRunner.query(`DROP TABLE collections`);
  }
}
