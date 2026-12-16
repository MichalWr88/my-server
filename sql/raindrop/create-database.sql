-- Run once as a Postgres administrator:
--   psql -h <host> -U postgres -v ON_ERROR_STOP=1 -v app_password='<password>' -f sql/raindrop/create-database.sql
-- Then create the tables as raindrop_app: npm run raindrop:migrate
CREATE ROLE raindrop_app LOGIN PASSWORD :'app_password';
CREATE DATABASE raindrop OWNER raindrop_app;
\connect raindrop
CREATE EXTENSION IF NOT EXISTS vector;
