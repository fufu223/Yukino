use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sqlite(String),
    #[error("invalid argument: {0}")]
    Invalid(String),
}

impl From<rusqlite::Error> for DbError {
    fn from(value: rusqlite::Error) -> Self {
        DbError::Sqlite(value.to_string())
    }
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    pub id: i64,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: i64,
    pub session_id: i64,
    pub role: String,
    pub content: String,
    pub created_at: String,
    pub status: String,
    pub error: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub messages: Vec<ChatMessage>,
    pub has_more: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextMessage {
    pub role: String,
    pub content: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    pub id: i64,
    pub category: String,
    pub content: String,
    pub importance: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RelationshipState {
    pub id: i64,
    pub familiarity: f64,
    pub trust: f64,
    pub closeness: f64,
    pub initiative: f64,
    pub stage: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RelationshipEvent {
    pub id: i64,
    pub event_type: String,
    pub description: String,
    pub score_changes: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RelationshipDeltas {
    #[serde(default)]
    pub familiarity: f64,
    #[serde(default)]
    pub trust: f64,
    #[serde(default)]
    pub closeness: f64,
    #[serde(default)]
    pub initiative: f64,
}

pub fn stage_for_scores(familiarity: f64, trust: f64, closeness: f64, initiative: f64) -> &'static str {
    let avg = (familiarity + trust + closeness + initiative) / 4.0;
    if avg >= 70.0 {
        "D"
    } else if avg >= 45.0 {
        "C"
    } else if avg >= 20.0 {
        "B"
    } else {
        "A"
    }
}

/// Legacy schema, kept verbatim. `initialize` additionally runs idempotent
/// `ALTER TABLE` migrations for the Status/Error columns.
const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS ChatSessions (
    Id        INTEGER PRIMARY KEY AUTOINCREMENT,
    Title     TEXT    NOT NULL DEFAULT '新对话',
    CreatedAt TEXT    NOT NULL,
    UpdatedAt TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS ChatMessages (
    Id        INTEGER PRIMARY KEY AUTOINCREMENT,
    SessionId INTEGER NOT NULL REFERENCES ChatSessions(Id) ON DELETE CASCADE,
    Role      TEXT    NOT NULL,
    Content   TEXT    NOT NULL,
    CreatedAt TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS IX_ChatMessages_Session ON ChatMessages(SessionId, Id);

CREATE TABLE IF NOT EXISTS Memories (
    Id          INTEGER PRIMARY KEY AUTOINCREMENT,
    Category    TEXT    NOT NULL,
    Content     TEXT    NOT NULL,
    Importance  INTEGER NOT NULL DEFAULT 1,
    CreatedAt   TEXT    NOT NULL,
    UpdatedAt   TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS Relationship (
    Id          INTEGER PRIMARY KEY AUTOINCREMENT,
    Familiarity REAL    NOT NULL DEFAULT 0,
    Trust       REAL    NOT NULL DEFAULT 0,
    Closeness   REAL    NOT NULL DEFAULT 0,
    Initiative  REAL    NOT NULL DEFAULT 0,
    Stage       TEXT    NOT NULL DEFAULT 'A',
    UpdatedAt   TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS RelationshipEvents (
    Id           INTEGER PRIMARY KEY AUTOINCREMENT,
    EventType    TEXT    NOT NULL,
    Description  TEXT    NOT NULL,
    ScoreChanges TEXT    NOT NULL,
    CreatedAt    TEXT    NOT NULL
);
"#;

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self, DbError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|e| DbError::Sqlite(e.to_string()))?;
            }
        }
        let conn = Connection::open(path)?;
        Self::from_conn(conn)
    }

    pub fn open_in_memory() -> Result<Self, DbError> {
        let conn = Connection::open_in_memory()?;
        Self::from_conn(conn)
    }

    fn from_conn(conn: Connection) -> Result<Self, DbError> {
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let db = Self { conn: Mutex::new(conn) };
        db.initialize()?;
        db.ensure_default_session()?;
        Ok(db)
    }

    fn initialize(&self) -> Result<(), DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        conn.execute_batch(SCHEMA)?;
        let mut stmt = conn.prepare("PRAGMA table_info(ChatMessages)")?;
        let names: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<Result<_, _>>()?;
        for (name, definition) in [
            ("Status", "TEXT NOT NULL DEFAULT 'Completed'"),
            ("Error", "TEXT NOT NULL DEFAULT ''"),
        ] {
            if names.iter().any(|n| n.eq_ignore_ascii_case(name)) {
                continue;
            }
            conn.execute_batch(&format!("ALTER TABLE ChatMessages ADD COLUMN {name} {definition}"))?;
        }
        Ok(())
    }

    // ---------------- sessions ----------------
    pub fn ensure_default_session(&self) -> Result<i64, DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let now = now_iso();
        conn.execute(
            "INSERT OR IGNORE INTO ChatSessions (Id, Title, CreatedAt, UpdatedAt) VALUES (1, '雪乃との対話', ?1, ?1)",
            params![now],
        )?;
        Ok(1)
    }

    pub fn list_sessions(&self) -> Result<Vec<ChatSession>, DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let mut stmt = conn.prepare(
            "SELECT Id, Title, CreatedAt, UpdatedAt FROM ChatSessions ORDER BY UpdatedAt DESC, Id DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ChatSession {
                id: row.get(0)?,
                title: row.get(1)?,
                created_at: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn create_session(&self, title: &str) -> Result<ChatSession, DbError> {
        let title = title.trim();
        let title = if title.is_empty() { "新对话" } else { title };
        let now = now_iso();
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        conn.execute(
            "INSERT INTO ChatSessions (Title, CreatedAt, UpdatedAt) VALUES (?1, ?2, ?2)",
            params![title, now],
        )?;
        let id = conn.last_insert_rowid();
        Ok(ChatSession {
            id,
            title: title.to_string(),
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn rename_session(&self, id: i64, title: &str) -> Result<(), DbError> {
        let title = title.trim();
        if title.is_empty() {
            return Err(DbError::Invalid("title must not be empty".into()));
        }
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        conn.execute(
            "UPDATE ChatSessions SET Title = ?1, UpdatedAt = ?2 WHERE Id = ?3",
            params![title, now_iso(), id],
        )?;
        Ok(())
    }

    pub fn delete_session(&self, id: i64) -> Result<bool, DbError> {
        if id == 1 {
            return Err(DbError::Invalid("default session cannot be deleted".into()));
        }
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let changed = conn.execute("DELETE FROM ChatSessions WHERE Id = ?1", params![id])?;
        Ok(changed > 0)
    }

    // ---------------- chat messages ----------------
    /// Insert a full user/assistant turn atomically and bump session UpdatedAt.
    pub fn add_turn(
        &self,
        session_id: i64,
        input: &str,
        content: &str,
        status: &str,
        error: &str,
    ) -> Result<(i64, i64), DbError> {
        let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let tx = conn.transaction()?;
        let now = now_iso();
        let insert = |role: &str, text: &str, err: &str| -> Result<i64, rusqlite::Error> {
            tx.execute(
                "INSERT INTO ChatMessages (SessionId, Role, Content, CreatedAt, Status, Error) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![session_id, role, text, now, status, err],
            )?;
            Ok(tx.last_insert_rowid())
        };
        let user_id = insert("User", input, "")?;
        let assistant_id = insert("Assistant", content, error)?;
        tx.execute(
            "UPDATE ChatSessions SET UpdatedAt = ?1 WHERE Id = ?2",
            params![now, session_id],
        )?;
        tx.commit()?;
        Ok((user_id, assistant_id))
    }

    /// Recent completed turns in chronological order (for prompt context).
    pub fn get_recent_context(&self, session_id: i64, count: i64) -> Result<Vec<ContextMessage>, DbError> {
        let count = count.clamp(1, 1000);
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let mut stmt = conn.prepare(
            "SELECT Role, Content FROM ChatMessages WHERE SessionId = ?1 AND Status = 'Completed' ORDER BY Id DESC LIMIT ?2",
        )?;
        let mut list: Vec<ContextMessage> = stmt
            .query_map(params![session_id, count], |row| {
                Ok(ContextMessage { role: row.get(0)?, content: row.get(1)? })
            })?
            .collect::<Result<_, _>>()?;
        list.reverse();
        Ok(list)
    }

    pub fn load_page(
        &self,
        session_id: i64,
        before_id: Option<i64>,
        count: i64,
    ) -> Result<HistoryPage, DbError> {
        let count = count.clamp(1, 500);
        let before = before_id.unwrap_or(i64::MAX);
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let mut stmt = conn.prepare(
            "SELECT Id, SessionId, Role, Content, CreatedAt, Status, Error FROM ChatMessages WHERE SessionId = ?1 AND Id < ?2 ORDER BY Id DESC LIMIT ?3",
        )?;
        let mut messages: Vec<ChatMessage> = stmt
            .query_map(params![session_id, before, count + 1], |row| {
                Ok(ChatMessage {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    created_at: row.get(4)?,
                    status: row.get(5)?,
                    error: row.get(6)?,
                })
            })?
            .collect::<Result<_, _>>()?;
        let has_more = messages.len() as i64 > count;
        if has_more {
            messages.pop();
        }
        messages.reverse();
        Ok(HistoryPage { messages, has_more })
    }

    pub fn clear_session(&self, session_id: i64) -> Result<(), DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        conn.execute("DELETE FROM ChatMessages WHERE SessionId = ?1", params![session_id])?;
        Ok(())
    }

    // ---------------- memories ----------------
    pub fn get_memories(&self) -> Result<Vec<Memory>, DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let mut stmt = conn.prepare(
            "SELECT Id, Category, Content, Importance, CreatedAt, UpdatedAt FROM Memories ORDER BY Importance DESC, Id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Memory {
                id: row.get(0)?,
                category: row.get(1)?,
                content: row.get(2)?,
                importance: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn add_memory(&self, category: &str, content: &str, importance: i64) -> Result<Memory, DbError> {
        let content = content.trim();
        if content.is_empty() {
            return Err(DbError::Invalid("memory content must not be empty".into()));
        }
        let category = match category {
            "UserInfo" | "Preference" | "Experience" | "Relationship" => category,
            _ => return Err(DbError::Invalid("unknown memory category".into())),
        };
        let importance = importance.clamp(1, 5);
        let now = now_iso();
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        conn.execute(
            "INSERT INTO Memories (Category, Content, Importance, CreatedAt, UpdatedAt) VALUES (?1, ?2, ?3, ?4, ?4)",
            params![category, content, importance, now],
        )?;
        let id = conn.last_insert_rowid();
        Ok(Memory {
            id,
            category: category.to_string(),
            content: content.to_string(),
            importance,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn delete_memory(&self, id: i64) -> Result<bool, DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let changed = conn.execute("DELETE FROM Memories WHERE Id = ?1", params![id])?;
        Ok(changed > 0)
    }

    /// Lightweight relevance retrieval for prompts: keeps the highest-importance
    /// memories, preferring ones sharing characters with the user input.
    pub fn retrieve_relevant_memories(&self, input: &str, limit: usize) -> Result<Vec<String>, DbError> {
        let all = self.get_memories()?;
        if all.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let input_chars: std::collections::HashSet<char> = input
            .chars()
            .filter(|c| !c.is_whitespace() && !c.is_ascii_punctuation())
            .collect();
        let mut scored: Vec<(i64, &Memory)> = all
            .iter()
            .map(|m| {
                let overlap = m
                    .content
                    .chars()
                    .filter(|c| input_chars.contains(c))
                    .count() as i64;
                (overlap * 10 + m.importance, m)
            })
            .collect();
        scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
        Ok(scored
            .into_iter()
            .take(limit)
            .map(|(_, m)| format!("[{}] {}", m.category, m.content))
            .collect())
    }

    // ---------------- relationship ----------------
    pub fn get_relationship(&self) -> Result<RelationshipState, DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let now = now_iso();
        conn.execute(
            "INSERT OR IGNORE INTO Relationship (Id, Familiarity, Trust, Closeness, Initiative, Stage, UpdatedAt) VALUES (1, 0, 0, 0, 0, 'A', ?1)",
            params![now],
        )?;
        let state = conn.query_row(
            "SELECT Id, Familiarity, Trust, Closeness, Initiative, Stage, UpdatedAt FROM Relationship WHERE Id = 1",
            [],
            |row| {
                Ok(RelationshipState {
                    id: row.get(0)?,
                    familiarity: row.get(1)?,
                    trust: row.get(2)?,
                    closeness: row.get(3)?,
                    initiative: row.get(4)?,
                    stage: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            },
        )?;
        Ok(state)
    }

    /// Apply a relationship event: clamp each dimension to 0..100, recompute the
    /// stage (A-D), persist state + event atomically.
    pub fn apply_relationship_event(
        &self,
        event_type: &str,
        description: &str,
        deltas: &RelationshipDeltas,
    ) -> Result<RelationshipState, DbError> {
        let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let tx = conn.transaction()?;
        let now = now_iso();
        tx.execute(
            "INSERT OR IGNORE INTO Relationship (Id, Familiarity, Trust, Closeness, Initiative, Stage, UpdatedAt) VALUES (1, 0, 0, 0, 0, 'A', ?1)",
            params![now],
        )?;
        let (f, t, c, i) = tx.query_row(
            "SELECT Familiarity, Trust, Closeness, Initiative FROM Relationship WHERE Id = 1",
            [],
            |row| Ok((row.get::<_, f64>(0)?, row.get::<_, f64>(1)?, row.get::<_, f64>(2)?, row.get::<_, f64>(3)?)),
        )?;
        let nf = (f + deltas.familiarity).clamp(0.0, 100.0);
        let nt = (t + deltas.trust).clamp(0.0, 100.0);
        let nc = (c + deltas.closeness).clamp(0.0, 100.0);
        let ni = (i + deltas.initiative).clamp(0.0, 100.0);
        let stage = stage_for_scores(nf, nt, nc, ni);
        tx.execute(
            "UPDATE Relationship SET Familiarity=?1, Trust=?2, Closeness=?3, Initiative=?4, Stage=?5, UpdatedAt=?6 WHERE Id=1",
            params![nf, nt, nc, ni, stage, now],
        )?;
        let score_changes = serde_json::to_string(&serde_json::json!({
            "Familiarity": deltas.familiarity,
            "Trust": deltas.trust,
            "Closeness": deltas.closeness,
            "Initiative": deltas.initiative,
        }))
        .unwrap_or_else(|_| "{}".into());
        tx.execute(
            "INSERT INTO RelationshipEvents (EventType, Description, ScoreChanges, CreatedAt) VALUES (?1, ?2, ?3, ?4)",
            params![event_type, description, score_changes, now],
        )?;
        tx.commit()?;
        Ok(RelationshipState {
            id: 1,
            familiarity: nf,
            trust: nt,
            closeness: nc,
            initiative: ni,
            stage: stage.to_string(),
            updated_at: now,
        })
    }

    pub fn get_relationship_events(&self, limit: i64) -> Result<Vec<RelationshipEvent>, DbError> {
        let limit = limit.clamp(1, 200);
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let mut stmt = conn.prepare(
            "SELECT Id, EventType, Description, ScoreChanges, CreatedAt FROM RelationshipEvents ORDER BY Id DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit], |row| {
            Ok(RelationshipEvent {
                id: row.get(0)?,
                event_type: row.get(1)?,
                description: row.get(2)?,
                score_changes: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn table_names(&self) -> Result<Vec<String>, DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn chat_message_columns(&self) -> Result<Vec<String>, DbError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let mut stmt = conn.prepare("PRAGMA table_info(ChatMessages)")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_db_has_exact_five_legacy_tables_and_default_session() {
        let db = Db::open_in_memory().unwrap();
        let tables = db.table_names().unwrap();
        for expected in ["ChatMessages", "ChatSessions", "Memories", "Relationship", "RelationshipEvents"] {
            assert!(tables.contains(&expected.to_string()), "missing table {expected}");
        }
        assert_eq!(tables.len(), 5);
        let sessions = db.list_sessions().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, 1);
        assert_eq!(sessions[0].title, "雪乃との対話");
    }

    #[test]
    fn legacy_schema_migration_preserves_messages_and_adds_columns() {
        let dir = std::env::temp_dir().join(format!("yukino-v2-db-legacy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("yukino.db");
        {
            // Simulate a database written by an older app version without Status/Error.
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                r#"
                CREATE TABLE ChatSessions (Id INTEGER PRIMARY KEY AUTOINCREMENT, Title TEXT NOT NULL DEFAULT '新对话', CreatedAt TEXT NOT NULL, UpdatedAt TEXT NOT NULL);
                CREATE TABLE ChatMessages (Id INTEGER PRIMARY KEY AUTOINCREMENT, SessionId INTEGER NOT NULL REFERENCES ChatSessions(Id) ON DELETE CASCADE, Role TEXT NOT NULL, Content TEXT NOT NULL, CreatedAt TEXT NOT NULL);
                CREATE TABLE Memories (Id INTEGER PRIMARY KEY AUTOINCREMENT, Category TEXT NOT NULL, Content TEXT NOT NULL, Importance INTEGER NOT NULL DEFAULT 1, CreatedAt TEXT NOT NULL, UpdatedAt TEXT NOT NULL);
                CREATE TABLE Relationship (Id INTEGER PRIMARY KEY AUTOINCREMENT, Familiarity REAL NOT NULL DEFAULT 0, Trust REAL NOT NULL DEFAULT 0, Closeness REAL NOT NULL DEFAULT 0, Initiative REAL NOT NULL DEFAULT 0, Stage TEXT NOT NULL DEFAULT 'A', UpdatedAt TEXT NOT NULL);
                CREATE TABLE RelationshipEvents (Id INTEGER PRIMARY KEY AUTOINCREMENT, EventType TEXT NOT NULL, Description TEXT NOT NULL, ScoreChanges TEXT NOT NULL, CreatedAt TEXT NOT NULL);
                INSERT INTO ChatSessions (Id, Title, CreatedAt, UpdatedAt) VALUES (1, 'old', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z');
                INSERT INTO ChatMessages (SessionId, Role, Content, CreatedAt) VALUES (1, 'User', 'old question', '2025-01-01T00:00:00Z');
                INSERT INTO ChatMessages (SessionId, Role, Content, CreatedAt) VALUES (1, 'Assistant', 'old answer', '2025-01-01T00:00:01Z');
                INSERT INTO Relationship (Id, Familiarity, Trust, Closeness, Initiative, Stage, UpdatedAt) VALUES (1, 10, 5, 3, 2, 'A', '2025-01-01T00:00:00Z');
                "#,
            )
            .unwrap();
        }
        let db = Db::open(&path).unwrap();
        let cols = db.chat_message_columns().unwrap();
        assert!(cols.iter().any(|c| c == "Status"));
        assert!(cols.iter().any(|c| c == "Error"));
        let page = db.load_page(1, None, 100).unwrap();
        assert_eq!(page.messages.len(), 2);
        assert_eq!(page.messages[0].content, "old question");
        assert_eq!(page.messages[0].status, "Completed");
        assert_eq!(page.messages[0].error, "");
        // Reopening is idempotent.
        drop(db);
        let db = Db::open(&path).unwrap();
        assert_eq!(db.load_page(1, None, 100).unwrap().messages.len(), 2);
        assert_eq!(db.get_relationship().unwrap().familiarity, 10.0);
        // Context only includes completed messages (migrated rows default Completed).
        let ctx = db.get_recent_context(1, 20).unwrap();
        assert_eq!(ctx.len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn add_turn_is_atomic_and_context_excludes_non_completed() {
        let db = Db::open_in_memory().unwrap();
        let (u1, a1) = db.add_turn(1, "q1", "a1", "Completed", "").unwrap();
        assert!(u1 < a1);
        db.add_turn(1, "q2", "partial", "Stopped", "").unwrap();
        db.add_turn(1, "q3", "", "Failed", "network down").unwrap();
        db.add_turn(1, "q4", "a4", "Completed", "").unwrap();
        let ctx = db.get_recent_context(1, 20).unwrap();
        assert_eq!(ctx.len(), 4);
        assert_eq!(ctx[0].content, "q1");
        assert_eq!(ctx[1].content, "a1");
        assert_eq!(ctx[2].content, "q4");
        assert_eq!(ctx[3].content, "a4");
        let page = db.load_page(1, None, 100).unwrap();
        assert_eq!(page.messages.len(), 8);
        assert_eq!(page.messages[3].status, "Stopped");
        assert_eq!(page.messages[5].error, "network down");
    }

    #[test]
    fn pagination_has_no_gaps_or_duplicates() {
        let db = Db::open_in_memory().unwrap();
        for i in 0..6 {
            db.add_turn(1, &format!("q{i}"), &format!("a{i}"), "Completed", "").unwrap();
        }
        let latest = db.load_page(1, None, 10).unwrap();
        assert_eq!(latest.messages.len(), 10);
        assert!(latest.has_more);
        let oldest_id = latest.messages[0].id;
        let older = db.load_page(1, Some(oldest_id), 10).unwrap();
        assert_eq!(older.messages.len(), 2);
        assert!(!older.has_more);
        let mut all: Vec<i64> = older.messages.iter().chain(latest.messages.iter()).map(|m| m.id).collect();
        let count = all.len();
        all.sort_unstable();
        all.dedup();
        assert_eq!(all.len(), count);
        assert_eq!(count, 12);
        assert_eq!(latest.messages.last().unwrap().content, "a5");
    }

    #[test]
    fn clear_session_and_sessions_crud() {
        let db = Db::open_in_memory().unwrap();
        db.add_turn(1, "q", "a", "Completed", "").unwrap();
        let extra = db.create_session("学习").unwrap();
        assert_ne!(extra.id, 1);
        db.add_turn(extra.id, "q2", "a2", "Completed", "").unwrap();
        db.rename_session(extra.id, "新标题").unwrap();
        let sessions = db.list_sessions().unwrap();
        assert!(sessions.iter().any(|s| s.id == extra.id && s.title == "新标题"));
        db.clear_session(1).unwrap();
        assert_eq!(db.load_page(1, None, 100).unwrap().messages.len(), 0);
        assert_eq!(db.load_page(extra.id, None, 100).unwrap().messages.len(), 2);
        assert!(db.delete_session(extra.id).unwrap());
        assert!(db.delete_session(1).is_err());
        assert!(db.load_page(extra.id, None, 100).unwrap().messages.is_empty(), "cascade delete");
    }

    #[test]
    fn memories_crud_and_relevance() {
        let db = Db::open_in_memory().unwrap();
        let m1 = db.add_memory("UserInfo", "喜欢在深夜写 Rust 代码", 4).unwrap();
        let m2 = db.add_memory("Preference", "喜欢红茶", 2).unwrap();
        assert!(db.add_memory("Bad", "x", 1).is_err());
        assert!(db.add_memory("UserInfo", "   ", 1).is_err());
        assert_eq!(db.get_memories().unwrap().len(), 2);
        let relevant = db.retrieve_relevant_memories("今天又在写代码", 2).unwrap();
        assert!(relevant[0].contains("Rust"));
        assert!(relevant.iter().any(|r| r.contains("红茶")));
        assert!(db.delete_memory(m1.id).unwrap());
        assert!(!db.delete_memory(m1.id).unwrap());
        assert_eq!(db.get_memories().unwrap()[0].id, m2.id);
    }

    #[test]
    fn relationship_events_accumulate_and_update_stage() {
        let db = Db::open_in_memory().unwrap();
        let initial = db.get_relationship().unwrap();
        assert_eq!(initial.stage, "A");
        assert_eq!(initial.familiarity, 0.0);
        let after = db
            .apply_relationship_event(
                "FocusCompleted",
                "完成 25 分钟专注陪伴",
                &RelationshipDeltas { familiarity: 30.0, trust: 25.0, closeness: 25.0, initiative: 10.0 },
            )
            .unwrap();
        assert_eq!(after.familiarity, 30.0);
        assert_eq!(after.stage, "B");
        let clamped = db
            .apply_relationship_event(
                "FocusCompleted",
                "完成 45 分钟专注陪伴",
                &RelationshipDeltas { familiarity: 200.0, trust: 0.0, closeness: 0.0, initiative: 0.0 },
            )
            .unwrap();
        assert_eq!(clamped.familiarity, 100.0);
        let events = db.get_relationship_events(10).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].event_type, "FocusCompleted");
        assert!(events[0].score_changes.contains("Familiarity"));
        assert_eq!(stage_for_scores(10.0, 10.0, 10.0, 10.0), "A");
        assert_eq!(stage_for_scores(50.0, 50.0, 50.0, 50.0), "C");
        assert_eq!(stage_for_scores(80.0, 80.0, 80.0, 80.0), "D");
    }

    #[test]
    fn add_turn_rolls_back_when_session_is_missing() {
        let db = Db::open_in_memory().unwrap();
        let err = db.add_turn(9999, "q", "a", "Completed", "");
        assert!(err.is_err(), "foreign key violation must roll back the whole turn");
        assert_eq!(db.load_page(1, None, 10).unwrap().messages.len(), 0);
    }

    #[test]
    fn reads_copy_of_real_legacy_database_if_present() {
        // Read-only compatibility smoke test against a copy of the machine's
        // actual legacy database; the original file is never opened here.
        let real = crate::data::paths::db_path();
        if !real.is_file() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("yukino-v2-db-realcopy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let copy = dir.join("yukino.db");
        std::fs::copy(&real, &copy).unwrap();
        let db = Db::open(&copy).unwrap();
        let tables = db.table_names().unwrap();
        for expected in ["ChatMessages", "ChatSessions", "Memories", "Relationship", "RelationshipEvents"] {
            assert!(tables.contains(&expected.to_string()), "real DB missing {expected}");
        }
        assert!(tables.len() == 5, "unexpected tables: {tables:?}");
        let sessions = db.list_sessions().unwrap();
        assert!(sessions.iter().any(|s| s.id == 1));
        let _ = db.load_page(1, None, 100).unwrap();
        let _ = db.get_memories().unwrap();
        let _ = db.get_relationship().unwrap();
        let _ = db.get_relationship_events(20).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
