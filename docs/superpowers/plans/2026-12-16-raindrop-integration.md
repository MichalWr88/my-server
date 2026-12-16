# Integracja Raindrop + wyszukiwanie semantyczne: plan implementacji

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (recommended here) or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Context

**Po co:** zakładki w Raindrop mają `title` i `note` raz po polsku, raz po angielsku, i nie da się ich przeszukiwać znaczeniowo. Chcemy ujednolicić języki, trzymać kopię w Postgresie z wektorem i szukać po polsku i po angielsku. Przy okazji my-server dostaje endpointy do zarządzania Raindropem.

**Goal:** moduł `api/raindrop` w my-server, baza Postgres z pgvector i kontrakt dla workflowów n8n, które ją zasilają.

**Architecture:** n8n robi crona, pobieranie, tłumaczenie, embedding i zapis wprost do Postgresa. my-server ma schemat bazy, endpointy Raindrop i wyszukiwanie semantyczne, a po embedding zapytania woła webhook n8n. Postgres to drugi, osobny `DataSource`; MySQL z użytkownikami zostaje bez zmian.

**Tech Stack:** Fastify 5, Zod 3, TypeORM 0.3.31, `pg`, pgvector, `node:test` + ts-node, n8n, Ollama `bge-m3`.

**Spec:** opis zadania z rozmowy i poniższe decyzje. Osobnego pliku spec nie ma.

### Decyzje

| Temat | Ustalenie |
|---|---|
| Języki | `title` i `excerpt` po angielsku, `note` po polsku |
| Gdzie tłumaczenia | Nadpisują Raindrop i trafiają do bazy; oryginały w kolumnie `original` |
| Model | `bge-m3` w Ollamie, `vector(1024)` (zamiast angielskiego `mxbai-embed-large`) |
| Usuwanie kolekcji | Tylko wskazane ID; zakładki trafiają w Raindrop do kosza |

### Ograniczenia Raindrop API

- Nie da się utworzyć tagu. `POST /tags` zapisuje go w naszej bazie, a w Raindrop pojawi się po przypisaniu do zakładki.
- API tagów nie ma opisu, a dokumentacja tworzenia i edycji kolekcji go nie wymienia. Opisy trzymamy tylko w bazie.
- Usuwanie wielu kolekcji pomija zagnieżdżone, jeśli nie podano ich ID.

## Global Constraints

- Raindrop: `https://api.raindrop.io/rest/v1`, nagłówek `Authorization: Bearer <RAINDROP_TOKEN>`, limit 120 zapytań/min, `perpage` maks. 50, `page` od 0.
- Limity pól: `title` 1000 znaków, `excerpt` i `note` po 10000.
- Każdy endpoint ma `preHandler: [server.authenticate]`.
- Brak konfiguracji Raindrop, Postgresa lub webhooka **nie może** zatrzymać serwera ani innych modułów. Konfigurację czytamy przy pierwszym użyciu, a brak daje 503.
- Zapis: najpierw Raindrop, potem baza.
- Testy nie wołają prawdziwego Raindropa. Testy bazy używają tylko `RAINDROP_TEST_DB_URL`.
- Nowe zmienne: `RAINDROP_TOKEN`, `RAINDROP_DB_HOST`, `RAINDROP_DB_PORT`, `RAINDROP_DB_USERNAME`, `RAINDROP_DB_PASSWORD`, `RAINDROP_DB_DATABASE`, `N8N_WEBHOOK_EMBEDDING`.
- Praca na gałęzi `feat/raindrop-integration`. Bez pushowania i wydawania wersji.

## Review Focus

1. Usunięcie kolekcji z podkolekcjami spoza listy: 409 z ich ID, nic nie zostaje usunięte (Task 3).
2. ID systemowe (`0`, `-1`, `-99`) w usuwaniu lub edycji: 400, żadne zapytanie nie wychodzi (Task 3).
3. Zmiana nazwy tagu na już istniejącą: 409, bo Raindrop po cichu scaliłby tagi (Task 3).
4. Zakładka edytowana przez API: stary wektor znika i n8n liczy go od nowa (Task 4).
5. n8n lub Ollama nie odpowiada albo zwraca wektor o złym wymiarze: 502 z czytelnym komunikatem (Task 5).

## Pliki

| Plik | Rola |
|---|---|
| `sql/raindrop/create-database.sql` | Baza, rola i rozszerzenie `vector`; uruchamia administrator |
| `src/entity/RaindropCollection.ts`, `RaindropTag.ts`, `RaindropBookmark.ts` | Encje |
| `src/migration/1765843200000-CreateRaindropTables.ts` | Tabele |
| `src/raindrop-data-source.ts` | Drugi `DataSource` |
| `src/service/raindrop/raindropErrors.ts` | `RaindropError` |
| `src/service/raindrop/raindropClient.ts` | HTTP do Raindrop |
| `src/service/raindrop/raindropStore.ts` | Zapytania do Postgresa |
| `src/service/raindrop/raindropService.ts` | Logika łącząca klienta, bazę i embedding |
| `src/service/raindrop/raindropSchema.ts` | Schematy Zod i typy |
| `src/service/n8n/n8nEmbeddingProvider.ts` | Webhook embeddingu; osobno, bo `n8nProvider.ts` rzuca błąd przy imporcie |
| `src/server/routes/raindropRoutes.ts` | Endpointy i obsługa błędów modułu |
| `docs/raindrop-n8n.md` | Kontrakt workflowów n8n |

Zmieniane: `package.json`, `src/server/routes/routing.ts`, `.github/workflows/self-workflow.yaml`.

## Endpointy (`/api/raindrop`)

| Metoda i ścieżka | Wejście | Wynik |
|---|---|---|
| `GET /collections` | | `{id, name, description, count, parentId}[]`, główne i zagnieżdżone |
| `POST /collections` | `{name, description?, parentId?}` | 201, kolekcja |
| `PATCH /collections/:id` | `{name?, description?}` | kolekcja |
| `DELETE /collections` | `{ids: number[]}` | `{deleted: number[]}` |
| `GET /tags` | | `{name, count, description}[]`, także tagi tylko lokalne (`count: 0`) |
| `POST /tags` | `{name, description?}` | 201, tag |
| `PATCH /tags/:name` | `{name?, description?}` | tag |
| `GET /bookmarks` | `?search&page=0&perpage=25` | `{items, count, page, perpage}` |
| `GET /collections/:id/bookmarks` | jak wyżej | jak wyżej |
| `PATCH /bookmarks/:id` | `{title?, excerpt?, note?, link?, tags?, collectionId?}` | zakładka |
| `GET /bookmarks/semantic` | `?q&limit=10&collectionId?` | `{id, title, excerpt, note, link, collectionId, score}[]` |

---

### Task 1: Baza i warstwa danych

**Files:** Create: SQL, encje, migracja, `raindrop-data-source.ts`, `raindropErrors.ts`, `raindropStore.ts`. Modify: `package.json`. Test: `src/service/raindrop/raindropStore.spec.ts`.

**Interfaces, produces:**

```ts
class RaindropError extends Error { constructor(readonly statusCode: number, message: string, readonly details?: unknown) }
const RaindropDataSource: DataSource                       // jedyny eksport typu DataSource w pliku (wymóg CLI)
function getRaindropDataSource(): Promise<DataSource>      // leniwa inicjalizacja
const EMBEDDING_DIMENSIONS = 1024                          // eksport z RaindropBookmark.ts

interface BookmarkPatch { title?: string; excerpt?: string; note?: string; link?: string; collectionId?: number }
interface SemanticHit { id: number; title: string; excerpt: string; note: string; link: string; collectionId: number; score: number }
interface RaindropStore {
  listCollections(): Promise<{ id: number; name: string; description: string | null }[]>
  saveCollection(id: number, name: string, description?: string | null): Promise<string | null> // zwraca opis; undefined = nie zmieniaj
  deleteCollections(ids: number[]): Promise<void>          // transakcja: kolekcje i ich zakładki
  listTags(): Promise<{ name: string; description: string | null }[]>
  saveTag(name: string, description?: string | null): Promise<string | null>
  renameTag(from: string, to: string): Promise<void>
  updateBookmark(id: number, patch: BookmarkPatch): Promise<void> // brak wiersza = nic nie rób, doda go n8n
  semanticSearch(embedding: number[], limit: number, collectionId?: number): Promise<SemanticHit[]>
}
function createRaindropStore(db: () => Promise<DataSource>): RaindropStore
```

- [ ] **Step 1:** `git switch -c feat/raindrop-integration`, skopiuj ten plan do `docs/superpowers/plans/2026-12-16-raindrop-integration.md`, potem `npm i pg`. Dodaj skrypty:

```json
"test": "node --require ts-node/register --test \"src/**/*.spec.ts\"",
"raindrop:migrate": "typeorm-ts-node-commonjs migration:run -d src/raindrop-data-source.ts",
"raindrop:migrate:revert": "typeorm-ts-node-commonjs migration:revert -d src/raindrop-data-source.ts"
```

- [ ] **Step 2:** Napisz `create-database.sql` dla `psql` z konta administratora. Hasło podawane jest przez `-v app_password=...`, nigdy w pliku:

```sql
CREATE ROLE raindrop_app LOGIN PASSWORD :'app_password';
CREATE DATABASE raindrop OWNER raindrop_app;
\connect raindrop
CREATE EXTENSION IF NOT EXISTS vector;
```

- [ ] **Step 3:** Napisz migrację (`down` usuwa trzy tabele) i zgodne z nią encje:

```sql
CREATE TABLE collections (
  id bigint PRIMARY KEY, name text NOT NULL, description text,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE tags (
  name text PRIMARY KEY, description text,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE bookmarks (
  id bigint PRIMARY KEY, collection_id bigint NOT NULL,
  title text NOT NULL, excerpt text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
  link text NOT NULL, original jsonb NOT NULL,
  embedding vector(1024), embedding_model text,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX bookmarks_collection_id_idx ON bookmarks (collection_id);
```

Bez klucza obcego na `collection_id`, bo „Unsorted” ma ID `-1`. Bez indeksu HNSW: przy prywatnej liczbie zakładek dokładne wyszukiwanie wystarcza i nie gubi wyników przy filtrze kolekcji.

- [ ] **Step 4:** Napisz `raindrop-data-source.ts`: import `dotenv/config`, `type: "postgres"`, `synchronize: false`, `installExtensions: false`, `parseInt8: true`, `connectTimeoutMS: 5000`, migracja podana jako klasa. `getRaindropDataSource()` współdzieli trwającą inicjalizację, po błędzie pozwala spróbować ponownie, a brak zmiennych lub połączenia zamienia na `RaindropError(503, ...)`.

- [ ] **Step 5: Testy, które mają nie przejść.** Osobny `DataSource` z `RAINDROP_TEST_DB_URL`, migracja w `before`, czyszczenie tabel w `beforeEach`, `skip` bez tej zmiennej:

```ts
// "saveCollection bez opisu zachowuje istniejący opis"
await store.saveCollection(1, "Dev", "opis");
assert.equal(await store.saveCollection(1, "Dev 2"), "opis");

// "updateBookmark zeruje wektor tylko przy zmianie tekstu"
await store.updateBookmark(10, { collectionId: 2 });
assert.equal(await hasEmbedding(10), true);
await store.updateBookmark(10, { title: "New" });
assert.equal(await hasEmbedding(10), false);

// "semanticSearch sortuje po podobieństwie, filtruje kolekcję i pomija brak wektora"
// e(i) = wektor jednostkowy 1024; 10:e(0) kol.1, 11:e(1) kol.1, 12:e(0) kol.2, 13:NULL kol.1
assert.deepEqual((await store.semanticSearch(e(0), 10, 1)).map(h => h.id), [10, 11]);
assert.equal((await store.semanticSearch(e(0), 1, 1))[0].score, 1);

// "deleteCollections usuwa kolekcję razem z jej zakładkami, a inne zostawia"
await store.deleteCollections([1]);
assert.deepEqual(await bookmarkIds(), [12]);
```

- [ ] **Step 6:** Uruchom lokalny Postgres i testy. Oczekiwane: FAIL (brak `createRaindropStore`).

```bash
docker run -d --name raindrop-test -e POSTGRES_PASSWORD=test -p 55432:5432 pgvector/pgvector:pg17
docker exec raindrop-test psql -U postgres -c 'CREATE EXTENSION vector'
RAINDROP_TEST_DB_URL=postgres://postgres:test@localhost:55432/postgres npm test
```

- [ ] **Step 7:** Zaimplementuj `createRaindropStore`. Wynik: `1 - (embedding <=> $1::vector) AS score`, sortowanie po `embedding <=> $1::vector`, parametr jako `JSON.stringify(embedding)`.
- [ ] **Step 8:** Testy: PASS. `npm run build`: bez błędów.
- [ ] **Step 9:** Commit `feat: add raindrop postgres schema and store`.

### Task 2: Klient Raindrop

**Files:** Create: `raindropClient.ts`. Test: `raindropClient.spec.ts`.

**Interfaces, consumes:** `RaindropError`. **Produces:**

```ts
interface RdCollection { _id: number; title: string; count: number; parent?: { $id: number } | null }
interface RdTag { _id: string; count: number }
interface RdBookmark { _id: number; title: string; excerpt: string; note: string; link: string; tags: string[]; collection: { $id: number }; created: string; lastUpdate: string }
interface BookmarkQuery { search?: string; page: number; perpage: number }
class RaindropClient {
  constructor(token: string | undefined, fetchFn?: typeof fetch)
  getCollections(): Promise<RdCollection[]>      // GET /collections + GET /collections/childrens
  getCollection(id: number): Promise<RdCollection>
  createCollection(title: string, parentId?: number): Promise<RdCollection>
  updateCollection(id: number, title: string): Promise<RdCollection>
  deleteCollections(ids: number[]): Promise<void>
  getTags(): Promise<RdTag[]>
  renameTag(from: string, to: string): Promise<void>   // PUT /tags {tags:[from], replace:to}
  getBookmarks(collectionId: number, q: BookmarkQuery): Promise<{ items: RdBookmark[]; count: number }>
  updateBookmark(id: number, patch: BookmarkPatch & { tags?: string[] }): Promise<RdBookmark>
}
```

- [ ] **Step 1: Testy** z podstawionym `fetchFn`:
  - `getCollections` łączy główne i zagnieżdżone w jedną listę.
  - `getBookmarks(0, {search: "c# & ąę", page: 2, perpage: 50})` woła `/raindrops/0`, a `new URL(url).searchParams.get("search")` równa się `"c# & ąę"`.
  - `updateBookmark(5, {collectionId: 7})` wysyła `{"collection":{"$id":7}}`.
  - Status 404 daje `RaindropError` 404, 429 daje 429, a 401, 500, błąd sieci i `{result:false}` przy statusie 200 dają 502.
  - Brak tokenu daje 503 bez wywołania `fetchFn`. Żaden komunikat błędu nie zawiera tokenu.
- [ ] **Step 2:** `npm test`: FAIL.
- [ ] **Step 3:** Zaimplementuj klienta: jedna prywatna metoda `request<T>`, `AbortSignal.timeout(15000)`.
- [ ] **Step 4:** `npm test`: PASS. Commit `feat: add raindrop api client`.

### Task 3: Endpointy kolekcji i tagów

**Files:** Create: `raindropSchema.ts`, `raindropService.ts`, `raindropRoutes.ts`. Modify: `routing.ts`. Test: `src/server/routes/raindropRoutes.spec.ts`.

**Interfaces, consumes:** `RaindropClient`, `RaindropStore`. **Produces:**

```ts
interface CollectionView { id: number; name: string; description: string | null; count: number; parentId: number | null }
interface TagView { name: string; count: number; description: string | null }
class RaindropService {
  constructor(client: RaindropClient, store: RaindropStore, embed: (text: string) => Promise<number[]>)
  getCollections(): Promise<CollectionView[]>
  addCollection(input: { name: string; description?: string | null; parentId?: number }): Promise<CollectionView>
  editCollection(id: number, patch: { name?: string; description?: string | null }): Promise<CollectionView>
  deleteCollections(ids: number[]): Promise<{ deleted: number[] }>
  getTags(): Promise<TagView[]>
  addTag(input: { name: string; description?: string | null }): Promise<TagView>
  editTag(name: string, patch: { name?: string; description?: string | null }): Promise<TagView>
}
const raindropRoutes: FastifyPluginAsync<{ service: RaindropService }>
```

- [ ] **Step 1: Testy** przez `fastify.inject`, z prawdziwym serwisem oraz atrapami klienta i bazy w pamięci:
  - Bez tokenu JWT: 401.
  - `GET /collections` łączy liczbę zakładek z Raindrop z opisem z bazy; brak wiersza daje `description: null`.
  - `PATCH /collections/3` z samym opisem nie woła `updateCollection`, a puste body daje 400.
  - `DELETE` z `[1]`, gdy kolekcja 2 ma rodzica 1: 409 i `details: {missingChildren: [2]}`, bez wywołania usuwania.
  - `DELETE` z `[1, 2, 2]`: 200 i `{deleted: [1, 2]}`.
  - `DELETE` z `[]`, `[0]`, `[-1]` lub `[-99]`: 400. Nieznane ID: 404. Żadne z nich niczego nie usuwa.
  - `POST /tags` z istniejącą nazwą (w Raindrop lub w bazie): 409. Nowy: 201, `count: 0`.
  - `PATCH /tags/ci%2Fcd` trafia w tag `ci/cd`. Zmiana nazwy na istniejącą: 409. Nieznany tag: 404.
  - Zmiana nazwy tagu tylko lokalnego nie woła Raindropa.
- [ ] **Step 2:** `npm test`: FAIL.
- [ ] **Step 3:** Zaimplementuj schematy, serwis i trasy. `setErrorHandler` wewnątrz pluginu zamienia `RaindropError` na `{message, details}` z jego statusem, błędy ze `statusCode` poniżej 500 przekazuje dalej, a resztę loguje i zwraca jako 500 `{message: "Internal server error"}`. Pozostałe moduły zachowują swoją obsługę błędów.
- [ ] **Step 4:** W `routing.ts` zarejestruj plugin z prefiksem `api/raindrop`. Do czasu Taska 5 `embed` rzuca `RaindropError(503, "Embedding webhook is not configured")`.
- [ ] **Step 5:** `npm test`: PASS, `npm run build`: bez błędów. Commit `feat: add raindrop collection and tag endpoints`.

### Task 4: Endpointy zakładek

**Files:** Modify: schematy, serwis, trasy i ich test.

**Interfaces, produces:**

```ts
interface BookmarkView { id: number; title: string; excerpt: string; note: string; link: string; tags: string[]; collectionId: number; created: string; lastUpdate: string }
searchBookmarks(collectionId: number, q: BookmarkQuery): Promise<{ items: BookmarkView[]; count: number; page: number; perpage: number }>
editBookmark(id: number, patch: BookmarkPatch & { tags?: string[] }): Promise<BookmarkView>
```

- [ ] **Step 1: Testy:**
  - `GET /bookmarks` woła klienta z kolekcją `0`, `page: 0`, `perpage: 25`. `perpage=51` i `page=-1` dają 400.
  - `GET /collections/-1/bookmarks` działa („Unsorted”).
  - `PATCH /bookmarks/10 {title: "New"}` zapisuje najpierw w Raindrop, potem w bazie, dokładnie z `{title: "New"}`.
  - Gdy Raindrop zwróci błąd, baza nie jest zmieniana.
  - `title` o długości 1001, puste body i `collectionId: -99` dają 400.
- [ ] **Step 2:** `npm test`: FAIL.
- [ ] **Step 3:** Zaimplementuj. Do bazy trafiają tylko pola z żądania, bez `tags`. Wektor zeruje `store.updateBookmark` z Taska 1.
- [ ] **Step 4:** `npm test`: PASS. Commit `feat: add raindrop bookmark endpoints`.

### Task 5: Wyszukiwanie semantyczne

**Files:** Create: `n8nEmbeddingProvider.ts` i jego spec. Modify: schematy, serwis, trasy, `routing.ts`, test tras.

**Interfaces, produces:**

```ts
function getEmbedding(text: string, fetchFn?: typeof fetch): Promise<number[]> // POST N8N_HOST + N8N_WEBHOOK_EMBEDDING
semanticSearch(q: string, limit: number, collectionId?: number): Promise<SemanticHit[]>
```

Kontrakt webhooka: żądanie `{"text": "..."}`, odpowiedź `{"embedding": number[1024]}`.

- [ ] **Step 1: Testy:**
  - Poprawna odpowiedź zwraca 1024 liczby.
  - Status 500, przekroczony czas, odpowiedź inna niż JSON i wektor o długości 768 dają `RaindropError` 502. Komunikat dla 768 zawiera `expected 1024`.
  - Brak zmiennych daje 503.
  - `GET /bookmarks/semantic?q=testowanie%20bazy&collectionId=1` przekazuje do bazy wektor, limit 10 i kolekcję 1.
  - `q` puste lub z samych spacji i `limit=51` dają 400. Ścieżka nie jest mylona z `/bookmarks/:id`.
- [ ] **Step 2:** `npm test`: FAIL.
- [ ] **Step 3:** Zaimplementuj z `AbortSignal.timeout(30000)`, bo Ollama może dopiero ładować model. W `routing.ts` podłącz `getEmbedding`.
- [ ] **Step 4:** `npm test`: PASS. Commit `feat: add semantic bookmark search`.

### Task 6: Kontrakt n8n i wdrożenie

**Files:** Create: `docs/raindrop-n8n.md`. Modify: `.github/workflows/self-workflow.yaml`.

- [ ] **Step 1:** Opisz workflow **„embedding zapytania”**: Webhook → `POST http://192.168.0.95:11434/api/embed` z `{"model": "bge-m3", "input": text}` → odpowiedź `{"embedding": embeddings[0]}`. Używamy `/api/embed`, bo zastąpił `/api/embeddings`; ma inny kształt żądania i odpowiedzi.

- [ ] **Step 2:** Opisz workflow **„synchronizacja”** (cron, bez równoległych uruchomień):
  1. Pobierz kolekcje i tagi. Zrób upsert nazw, nigdy nie zmieniając `description`. Usuń z bazy kolekcje, których nie ma w Raindrop. Tagów nie usuwaj, bo mogą być tylko lokalne.
  2. Pobierz wszystkie strony `GET /raindrops/0?perpage=50&page=N`, aż strona będzie pusta.
  3. Przetwarzaj zakładkę, gdy nie ma jej w bazie, gdy różni się `title`, `excerpt`, `note` lub `link`, albo gdy `embedding IS NULL`. Przy zmianie samej kolekcji popraw tylko `collection_id`. Porównujemy treść, a nie `lastUpdate`, bo nasz zapis do Raindrop też zmienia datę i powstałaby pętla.
  4. **Przed** tłumaczeniem zapisz surowe teksty. `original` powstaje raz i nie ma go w `DO UPDATE`:

```sql
INSERT INTO bookmarks (id, collection_id, title, excerpt, note, link, original)
VALUES ($1, $2, $3, $4, $5, $6, jsonb_build_object('title', $3::text, 'excerpt', $4::text, 'note', $5::text))
ON CONFLICT (id) DO UPDATE SET collection_id = EXCLUDED.collection_id, title = EXCLUDED.title,
  excerpt = EXCLUDED.excerpt, note = EXCLUDED.note, link = EXCLUDED.link,
  embedding = NULL, updated_at = now();
```

  5. LLM zwraca JSON `{title, excerpt, note}`: title i excerpt po angielsku, note po polsku. Tekst już we właściwym języku zostaje bez zmian, puste pole zostaje puste, nazwy własne i kod bez tłumaczenia. Niepoprawny JSON lub pusty `title` oznacza pominięcie zakładki.
  6. Jeśli teksty się zmieniły, wyślij `PUT /raindrop/{id}`, najwyżej 100 na minutę.
  7. Policz embedding z `title + "\n" + excerpt + "\n" + note`, a potem zapisz teksty, `embedding` i `embedding_model = 'bge-m3'`.
  8. Usuń z bazy zakładki nieobecne w Raindrop, ale tylko gdy krok 2 pobrał wszystkie strony bez błędu i wynik nie jest pusty.

- [ ] **Step 3:** Opisz pierwsze uruchomienie: kopia zapasowa w Raindrop, próba na jednej małej kolekcji, ręczna ocena tłumaczeń, dopiero potem całość. Dodaj sposób przywrócenia tekstów z `original`.
- [ ] **Step 4:** Dopisz siedem nowych zmiennych do kroku `.env` w workflow. Zaznacz w dokumentacji, że hasło do bazy ma być alfanumeryczne, bo `echo X=... >> .env` psuje znaki specjalne powłoki.
- [ ] **Step 5:** `npm test && npm run build`: bez błędów. Commit `docs: describe raindrop n8n workflows and deployment`.

---

## Po Twojej stronie

1. `ollama pull bge-m3`. n8n musi widzieć `192.168.0.95`, a Postgres musi być dostępny z n8n i z my-server.
2. pgvector zainstalowany na serwerze Postgresa. Sprawdzenie: `SELECT * FROM pg_available_extensions WHERE name = 'vector'`.
3. Test token z ustawień integracji w Raindrop.
4. Nowe zmienne w lokalnym `.env` i w sekretach GitHuba.
5. `create-database.sql` z konta administratora, potem `npm run raindrop:migrate`.
6. Dwa workflowy w n8n według `docs/raindrop-n8n.md`.

## Ryzyko poza zakresem

`POST /api/user/register` jest publiczny. Kto ma dostęp do serwera, może założyć konto, dostać token i usuwać Twoje kolekcje. Warto zamknąć rejestrację przed wdrożeniem tego modułu. Plan tego nie zmienia.

## Weryfikacja całości

1. `npm test` z `RAINDROP_TEST_DB_URL` (żaden test bazy nie jest pominięty) i `npm run build`.
2. `npm run dev`, logowanie, `GET /collections`, `/tags` i `/bookmarks?perpage=5`. Sprawdź, że Raindrop zwraca `count`, bo dokumentacja nie opisuje tej odpowiedzi.
3. Na **nowej kolekcji testowej**: utworzenie, zmiana nazwy i opisu, usunięcie. Istniejących kolekcji nie ruszamy.
4. Uruchomienie bez nowych zmiennych: `/status` i Jira działają, `/api/raindrop/*` zwraca 503.
5. Po synchronizacji małej kolekcji: to samo pytanie po polsku i po angielsku zwraca podobne zakładki. Drugi przebieg synchronizacji nie tłumaczy niczego ponownie.

## Sposób wykonania

Rekomendacja: **Native** (superpowers:executing-plans), czyli jedna sesja i przegląd całej gałęzi na końcu. Zadań jest mało, a każde korzysta z interfejsów poprzedniego. Alternatywa to **Subagent-driven**: osobny agent i przegląd dla każdego zadania, dokładniej, ale drożej.

## Zmiany po przeglądzie

Przegląd gałęzi wykazał, że plan w kilku miejscach pozwalał zgubić dane. Obowiązuje kod i [docs/raindrop-n8n.md](../../raindrop-n8n.md):

- Usunięcie kolekcji i synchronizacja nie kasują wierszy zakładek, tylko ustawiają `missing_since`.
- `original` trzyma ostatni tekst napisany przez człowieka, osobno dla każdego pola, a nie tylko pierwszy.
- Nowa kolumna `translated_at` oddziela „przetłumacz” od „policz wektor”.
- Każdy zapis sprawdza najpierw, czy baza działa, i dopiero potem zmienia Raindrop.
