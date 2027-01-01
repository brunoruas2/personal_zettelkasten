package db

import (
	"database/sql"
	"fmt"

	_ "modernc.org/sqlite"
)

func Open(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("open db: %w", err)
	}

	if _, err := db.Exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA foreign_keys = ON;
		PRAGMA busy_timeout = 5000;
	`); err != nil {
		return nil, fmt.Errorf("pragmas: %w", err)
	}

	if err := migrate(db); err != nil {
		return nil, fmt.Errorf("migrate: %w", err)
	}

	if err := evolve(db); err != nil {
		return nil, fmt.Errorf("evolve: %w", err)
	}

	return db, nil
}

// evolve applies additive schema changes to tables that already exist
// (ALTER TABLE ADD COLUMN). Safe to call on every boot.
func evolve(db *sql.DB) error {
	// Add user_id to zettels if migrated from pre-auth schema
	var hasUserID int
	if err := db.QueryRow(
		`SELECT COUNT(*) FROM pragma_table_info('zettels') WHERE name='user_id'`,
	).Scan(&hasUserID); err != nil {
		return err
	}
	if hasUserID == 0 {
		if _, err := db.Exec(
			`ALTER TABLE zettels ADD COLUMN user_id TEXT NOT NULL DEFAULT ''`,
		); err != nil {
			return fmt.Errorf("add user_id to zettels: %w", err)
		}
	}

	// Add settings column to users
	var hasSettings int
	if err := db.QueryRow(
		`SELECT COUNT(*) FROM pragma_table_info('users') WHERE name='settings'`,
	).Scan(&hasSettings); err != nil {
		return err
	}
	if hasSettings == 0 {
		if _, err := db.Exec(
			`ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'`,
		); err != nil {
			return fmt.Errorf("add settings to users: %w", err)
		}
	}

	// Add is_public to zettels
	var hasIsPublic int
	if err := db.QueryRow(
		`SELECT COUNT(*) FROM pragma_table_info('zettels') WHERE name='is_public'`,
	).Scan(&hasIsPublic); err != nil {
		return err
	}
	if hasIsPublic == 0 {
		if _, err := db.Exec(
			`ALTER TABLE zettels ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0`,
		); err != nil {
			return fmt.Errorf("add is_public to zettels: %w", err)
		}
	}

	// Add type to links (nullable — NULL means plain/child link, 'parent-ref' means [[^Title]], 'source-ref' means [[@Title]])
	var hasLinkType int
	if err := db.QueryRow(
		`SELECT COUNT(*) FROM pragma_table_info('links') WHERE name='type'`,
	).Scan(&hasLinkType); err != nil {
		return err
	}
	if hasLinkType == 0 {
		if _, err := db.Exec(
			`ALTER TABLE links ADD COLUMN type TEXT`,
		); err != nil {
			return fmt.Errorf("add type to links: %w", err)
		}
	}

	return nil
}

func migrate(db *sql.DB) error {
	_, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS backup_keys (
			key_hash   TEXT PRIMARY KEY,
			user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			created_at INTEGER NOT NULL
		);

		CREATE TABLE IF NOT EXISTS api_keys (
			key_hash     TEXT PRIMARY KEY,
			user_id      TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
			created_at   INTEGER NOT NULL,
			last_used_at INTEGER
		);

		CREATE TABLE IF NOT EXISTS users (
			id            TEXT PRIMARY KEY,
			username      TEXT UNIQUE NOT NULL,
			password_hash TEXT NOT NULL,
			role          TEXT NOT NULL DEFAULT 'member',
			created_at    INTEGER NOT NULL
		);

		CREATE TABLE IF NOT EXISTS invites (
			token      TEXT PRIMARY KEY,
			created_by TEXT NOT NULL REFERENCES users(id),
			used_by    TEXT REFERENCES users(id),
			expires_at INTEGER NOT NULL
		);

		CREATE TABLE IF NOT EXISTS refresh_tokens (
			token      TEXT PRIMARY KEY,
			user_id    TEXT NOT NULL REFERENCES users(id),
			expires_at INTEGER NOT NULL
		);

		CREATE TABLE IF NOT EXISTS webauthn_credentials (
			id         TEXT PRIMARY KEY,
			user_id    TEXT NOT NULL REFERENCES users(id),
			name       TEXT NOT NULL DEFAULT 'Passkey',
			credential TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS zettels (
			id         TEXT PRIMARY KEY,
			user_id    TEXT NOT NULL REFERENCES users(id),
			title      TEXT NOT NULL,
			body       TEXT NOT NULL DEFAULT '',
			tags       TEXT NOT NULL DEFAULT '[]',
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL,
			deleted_at INTEGER
		);

		CREATE TABLE IF NOT EXISTS links (
			source_id TEXT NOT NULL,
			target_id TEXT NOT NULL,
			PRIMARY KEY (source_id, target_id)
		);

		CREATE VIRTUAL TABLE IF NOT EXISTS zettels_fts USING fts5(
			title, body, tags,
			content='zettels',
			content_rowid='rowid'
		);

		CREATE TRIGGER IF NOT EXISTS zettels_ai AFTER INSERT ON zettels BEGIN
			INSERT INTO zettels_fts(rowid, title, body, tags)
			VALUES (new.rowid, new.title, new.body, new.tags);
		END;

		CREATE TRIGGER IF NOT EXISTS zettels_au AFTER UPDATE ON zettels BEGIN
			INSERT INTO zettels_fts(zettels_fts, rowid, title, body, tags)
			VALUES ('delete', old.rowid, old.title, old.body, old.tags);
			INSERT INTO zettels_fts(rowid, title, body, tags)
			VALUES (new.rowid, new.title, new.body, new.tags);
		END;

		CREATE TRIGGER IF NOT EXISTS zettels_ad AFTER DELETE ON zettels BEGIN
			INSERT INTO zettels_fts(zettels_fts, rowid, title, body, tags)
			VALUES ('delete', old.rowid, old.title, old.body, old.tags);
		END;

		-- Imagens ficam em tabela própria (nunca coluna em zettels): os triggers
		-- zettels_* acima copiam title/body/tags para o índice FTS5 em todo
		-- INSERT/UPDATE, e um BLOB ali dentro seria arrastado junto.
		-- PK composta porque o id é o sha256 do conteúdo: dois usuários com a
		-- mesma imagem colidiriam numa PK simples.
		CREATE TABLE IF NOT EXISTS images (
			id          TEXT NOT NULL,
			user_id     TEXT NOT NULL REFERENCES users(id),
			mime        TEXT NOT NULL,
			width       INTEGER NOT NULL DEFAULT 0,
			height      INTEGER NOT NULL DEFAULT 0,
			byte_len    INTEGER NOT NULL,
			data        BLOB NOT NULL,
			created_at  INTEGER NOT NULL,
			orphaned_at INTEGER,
			PRIMARY KEY (user_id, id)
		);

		CREATE INDEX IF NOT EXISTS idx_images_orphaned ON images(orphaned_at);

		CREATE TABLE IF NOT EXISTS image_refs (
			image_id  TEXT NOT NULL,
			zettel_id TEXT NOT NULL,
			PRIMARY KEY (image_id, zettel_id)
		);

		CREATE INDEX IF NOT EXISTS idx_image_refs_zettel ON image_refs(zettel_id);

		-- Desenhos (cena de traços + preview SVG) em tabela própria, pelo mesmo
		-- motivo das imagens: o JSON da cena é grande e, numa coluna de zettels,
		-- os triggers zettels_* o arrastariam para o índice FTS5. O id é gerado
		-- no cliente e é mutável (não é hash de conteúdo); a escrita é
		-- last-write-wins por updated_at, resolvida no SQL (ver drawings.Upsert).
		CREATE TABLE IF NOT EXISTS drawings (
			id          TEXT    NOT NULL,
			user_id     TEXT    NOT NULL REFERENCES users(id),
			scene       TEXT    NOT NULL,
			svg         TEXT    NOT NULL,
			byte_len    INTEGER NOT NULL,
			width       INTEGER NOT NULL DEFAULT 0,
			height      INTEGER NOT NULL DEFAULT 0,
			created_at  INTEGER NOT NULL,
			updated_at  INTEGER NOT NULL,
			orphaned_at INTEGER,
			PRIMARY KEY (user_id, id)
		);

		CREATE INDEX IF NOT EXISTS idx_drawings_updated ON drawings(user_id, updated_at);
		CREATE INDEX IF NOT EXISTS idx_drawings_orphaned ON drawings(orphaned_at);

		-- user_id entra na PK de refs (as de imagem não têm): ids de desenho vêm
		-- de generateId() no cliente, e dois usuários podem, em tese, colidir.
		CREATE TABLE IF NOT EXISTS drawing_refs (
			user_id    TEXT NOT NULL,
			drawing_id TEXT NOT NULL,
			zettel_id  TEXT NOT NULL,
			PRIMARY KEY (user_id, drawing_id, zettel_id)
		);

		CREATE INDEX IF NOT EXISTS idx_drawing_refs_zettel ON drawing_refs(user_id, zettel_id);

		-- Revisão espaçada removida do app: descarta a tabela e o índice de quem
		-- ainda os tem. Idempotente, roda em todo boot.
		DROP INDEX IF EXISTS idx_reviews_due;
		DROP TABLE IF EXISTS reviews;

		-- Posições soltas do Mapa antigo: descartadas. O Mapa atual usa map_islands.
		DROP INDEX IF EXISTS idx_positions_synced;
		DROP TABLE IF EXISTS positions;

		-- Tipos de zettel (cadastrados pelo usuário) e a atribuição de tipo/nível
		-- a cada zettel. Tabelas próprias: mudar o nível de
		-- um zettel não pode disparar os triggers do FTS5 nem avançar o updated_at
		-- do zettel (o corpo ficaria stale em todo aparelho).
		-- updated_at = relógio do cliente (decide o LWW); synced_at = relógio do
		-- servidor (cursor do delta). deleted_at = tombstone, para os outros
		-- aparelhos saberem pelo delta que o registro sumiu.
		CREATE TABLE IF NOT EXISTS zettel_types (
			user_id            TEXT NOT NULL,
			id                 TEXT NOT NULL,
			name               TEXT NOT NULL,
			slug               TEXT NOT NULL,
			icon               TEXT NOT NULL,
			color              TEXT NOT NULL,
			template           TEXT NOT NULL DEFAULT '',
			protected_sections TEXT NOT NULL DEFAULT '[]',
			levels             TEXT NOT NULL DEFAULT '[]',
			counts_progress    INTEGER NOT NULL DEFAULT 0,
			updated_at         INTEGER NOT NULL,
			synced_at          INTEGER NOT NULL,
			deleted_at         INTEGER,
			PRIMARY KEY (user_id, id)
		);
		CREATE INDEX IF NOT EXISTS idx_zettel_types_synced ON zettel_types(user_id, synced_at);
		-- Slug único só entre os tipos vivos: o de um tipo apagado pode ser reutilizado.
		CREATE UNIQUE INDEX IF NOT EXISTS idx_zettel_types_slug
			ON zettel_types(user_id, slug) WHERE deleted_at IS NULL;

		CREATE TABLE IF NOT EXISTS zettel_type_assignments (
			user_id    TEXT NOT NULL,
			zettel_id  TEXT NOT NULL,
			type_id    TEXT NOT NULL,
			level      TEXT NOT NULL DEFAULT '',
			updated_at INTEGER NOT NULL,
			synced_at  INTEGER NOT NULL,
			deleted_at INTEGER,
			PRIMARY KEY (user_id, zettel_id)
		);
		CREATE INDEX IF NOT EXISTS idx_type_assign_synced ON zettel_type_assignments(user_id, synced_at);
		CREATE INDEX IF NOT EXISTS idx_type_assign_type ON zettel_type_assignments(user_id, type_id, level)
			WHERE deleted_at IS NULL;

		-- Ilhas do Mapa: a posição das cidades (zettels), uma linha por ilha. O
		-- desenho depende da ordem em que as notas nasceram, por isso é gravado.
		-- Mesmos relógios dos tipos: updated_at (LWW) e synced_at (cursor).
		CREATE TABLE IF NOT EXISTS map_islands (
			user_id    TEXT NOT NULL,
			id         TEXT NOT NULL,
			data       TEXT NOT NULL,
			updated_at INTEGER NOT NULL,
			synced_at  INTEGER NOT NULL,
			PRIMARY KEY (user_id, id)
		);
		CREATE INDEX IF NOT EXISTS idx_map_islands_synced ON map_islands(user_id, synced_at);

		-- Link público de um zettel. Tabela própria: publicar não é editar (um
		-- UPDATE em zettels avançaria updated_at). Revogar = apagar a linha.
		CREATE TABLE IF NOT EXISTS public_links (
			token      TEXT PRIMARY KEY,
			user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			zettel_id  TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			UNIQUE (user_id, zettel_id)
		);
	`)
	return err
}
