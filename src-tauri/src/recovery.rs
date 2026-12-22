//! Recovery v1 plaintext, entirely inside the existing authenticated envelope:
//! magic | SQLite | included file bytes in manifest order | JSON | u32 LE JSON length.
//! No compression, archive extraction, attacker-controlled offsets or output paths.
use super::{backup_security, validate_shop, OsRng, RngCore};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

#[path = "recovery_files.rs"]
mod files;

pub(super) const MAGIC: &[u8] = b"Aimbroidery recovery\x01";
pub(super) const LIMIT: usize = 128 * 1024 * 1024;
const MAX_MANIFEST: usize = 4 * 1024 * 1024;
const MAX_FILES: usize = 10_000;
const TOO_LARGE: &str = "Recovery exceeds the 128 MiB or file inventory limit. Use Full Export (Zip) on protected storage.";
const INVALID: &str = "Invalid or incomplete recovery package. Nothing was replaced.";

#[derive(Serialize, Debug, Default)]
pub struct Coverage {
    pub included: usize,
    pub missing: Vec<String>,
    pub external: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    database: Content,
    files: Vec<Entry>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    path: String,
    status: Status,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Included(Content),
    Missing,
    External,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Content {
    size: usize,
    sha256: String,
}

impl Content {
    fn measure(bytes: &[u8]) -> Self {
        Self {
            size: bytes.len(),
            sha256: format!("{:x}", Sha256::digest(bytes)),
        }
    }

    fn take<'a>(&self, remaining: &mut &'a [u8]) -> Result<&'a [u8], String> {
        let (bytes, tail) = remaining.split_at_checked(self.size).ok_or(INVALID)?;
        if bytes.is_empty() || Self::measure(bytes).sha256 != self.sha256 {
            return Err("Recovery content failed SHA-256 verification.".into());
        }
        *remaining = tail;
        Ok(bytes)
    }
}

// Table, path, recorded hash and row filter for collection, validation and
// rebasing. A logo is stored directly in settings, not in the images table.
const LINKS: [(&str, &str, &str, &str); 5] = [
    ("images", "file_path", "file_hash", "TRUE"),
    ("design_files", "file_path", "file_hash", "TRUE"),
    ("design_approvals", "proof_file_path", "NULL", "TRUE"),
    ("sew_outs", "photo_path", "NULL", "TRUE"),
    ("settings", "value", "NULL", "key='business_logo_path'"),
];

type References = BTreeMap<String, Option<String>>;

fn sql_error(err: rusqlite::Error) -> String {
    format!("Could not prepare the recovery database: {err}")
}

fn references(db: &Connection) -> Result<References, String> {
    let mut refs = References::new();
    for (table, column, hash, filter) in LINKS {
        let query =
            format!("SELECT {column}, {hash} FROM {table} WHERE {filter} AND {column} IS NOT NULL");
        let mut stmt = db.prepare(&query).map_err(sql_error)?;
        let mut rows = stmt.query([]).map_err(sql_error)?;
        while let Some(row) = rows.next().map_err(sql_error)? {
            let path: String = row.get(0).map_err(sql_error)?;
            if path.is_empty() && hash == "NULL" {
                continue;
            }
            files::managed(&path)?;
            let known = refs.entry(path).or_default();
            if let Some(value) = row.get::<_, Option<String>>(1).map_err(sql_error)? {
                let value = value.to_ascii_lowercase();
                if known.as_ref().is_some_and(|other| *other != value) {
                    return Err("Conflicting hashes for the same shop file.".into());
                }
                *known = Some(value);
            }
            if refs.len() > MAX_FILES {
                return Err(TOO_LARGE.into());
            }
        }
    }
    Ok(refs)
}

fn check_hash(expected: &Option<String>, content: &Content, path: &str) -> Result<(), String> {
    if expected
        .as_ref()
        .is_some_and(|hash| *hash != content.sha256)
    {
        return Err(format!("File does not match its recorded SHA-256: {path}"));
    }
    Ok(())
}

fn check_schema(db: &Connection) -> Result<(), String> {
    db.execute_batch("PRAGMA trusted_schema=OFF;")
        .map_err(sql_error)?;
    let unsafe_schema: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN ('trigger', 'view'))",
            [],
            |row| row.get(0),
        )
        .map_err(sql_error)?;
    if unsafe_schema {
        return Err("Unsupported recovery schema. Nothing was replaced.".into());
    }
    validate_shop(db)
}

// Never operate on the live shop. Remove connection secrets, sessions and bearer
// links from the private copy, then compact again so deleted values are not shipped.
// The password hashes used to sign into the shop must survive a lost PC.
fn portable_snapshot(snapshot: &Path, clean: &Path) -> Result<References, String> {
    let db = Connection::open_with_flags(snapshot, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(sql_error)?;
    check_schema(&db)?;
    let lan: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM settings WHERE key='db_backend' AND value='postgres')",
            [],
            |row| row.get(0),
        )
        .map_err(sql_error)?;
    if lan {
        return Err("Recovery requires the active local SQLite shop, not PostgreSQL.".into());
    }
    db.execute_batch(
        "DELETE FROM settings WHERE lower(key) LIKE '%password%' OR lower(key) LIKE '%secret%'
             OR lower(key) LIKE '%passphrase%' OR lower(key) LIKE '%token%'
             OR lower(key) LIKE '%credential%' OR lower(key) GLOB '*_key'
             OR lower(key) GLOB 'cloud_auth_*' OR lower(key) GLOB 'cloud_backup_*'
             OR lower(key) GLOB 'db_pg_*' OR lower(key) GLOB '*_endpoint'
             OR value LIKE 'enc:v1:%';
         UPDATE settings SET value='false' WHERE key='portal_enabled';
         DELETE FROM workstation_sessions;
         DELETE FROM portal_tokens;
         UPDATE orders SET portal_token=NULL;
         UPDATE invoices SET portal_token=NULL;
         UPDATE design_approvals SET portal_token=NULL;
         UPDATE users SET password_hint=NULL;",
    )
    .map_err(sql_error)?;
    db.execute("VACUUM INTO ?1", [clean.to_string_lossy()])
        .map_err(sql_error)?;
    references(&db)
}

fn append(out: &mut Vec<u8>, file: File) -> Result<Content, String> {
    let start = out.len();
    let remaining = LIMIT.checked_sub(start).ok_or(TOO_LARGE)?;
    file.take(remaining as u64 + 1)
        .read_to_end(out)
        .map_err(|e| e.to_string())?;
    if out.len() > LIMIT {
        return Err(TOO_LARGE.into());
    }
    if start == out.len() {
        return Err("Empty managed file. Repair it before creating a recovery backup.".into());
    }
    Ok(Content::measure(&out[start..]))
}

pub(super) fn pack(snapshot: &Path, app_data: &Path) -> Result<(Vec<u8>, Coverage), String> {
    let clean = snapshot.with_extension("portable");
    let refs = portable_snapshot(snapshot, &clean)?;
    let mut out = MAGIC.to_vec();
    let database = append(&mut out, File::open(clean).map_err(|e| e.to_string())?)?;
    let mut entries = Vec::with_capacity(refs.len());
    for (path, hash) in refs {
        let status = if !files::managed(&path)? {
            Status::External
        } else {
            match files::open(app_data, &path) {
                Ok(file) => {
                    let content = append(&mut out, file)?;
                    check_hash(&hash, &content, &path)?;
                    Status::Included(content)
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => Status::Missing,
                Err(_) => return Err(format!("Cannot safely read managed file: {path}")),
            }
        };
        entries.push(Entry { path, status });
    }
    let manifest = Manifest {
        database,
        files: entries,
    };
    let json = serde_json::to_vec(&manifest).map_err(|e| e.to_string())?;
    if json.len() > MAX_MANIFEST || out.len() + json.len() + 4 > LIMIT {
        return Err(TOO_LARGE.into());
    }
    out.extend_from_slice(&json);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    Ok((out, manifest.coverage()))
}

impl Manifest {
    fn coverage(&self) -> Coverage {
        let mut coverage = Coverage::default();
        for entry in &self.files {
            match entry.status {
                Status::Included(_) => coverage.included += 1,
                Status::Missing => coverage.missing.push(entry.path.clone()),
                Status::External => coverage.external.push(entry.path.clone()),
            }
        }
        coverage
    }
}

pub(super) struct Package<'a> {
    manifest: Manifest,
    pub database: &'a [u8],
    assets: Vec<Option<&'a [u8]>>,
}

impl<'a> Package<'a> {
    pub fn parse(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() > LIMIT {
            return Err(TOO_LARGE.into());
        }
        let raw = bytes.strip_prefix(MAGIC).ok_or(INVALID)?;
        let (body, size) = raw.split_last_chunk::<4>().ok_or(INVALID)?;
        let len = u32::from_le_bytes(*size) as usize;
        if len > MAX_MANIFEST || len > body.len() {
            return Err(INVALID.into());
        }
        let (mut payload, json) = body.split_at(body.len() - len);
        let manifest: Manifest = serde_json::from_slice(json).map_err(|_| INVALID)?;
        if manifest.files.len() > MAX_FILES {
            return Err(INVALID.into());
        }
        let database = manifest.database.take(&mut payload)?;
        let mut assets = Vec::with_capacity(manifest.files.len());
        let mut last = "";
        for entry in &manifest.files {
            if entry.path.as_str() <= last {
                return Err(INVALID.into());
            }
            last = &entry.path;
            assets.push(match (&entry.status, files::managed(&entry.path)?) {
                (Status::Included(content), true) => Some(content.take(&mut payload)?),
                (Status::Missing, true) | (Status::External, false) => None,
                _ => return Err(INVALID.into()),
            });
        }
        if !payload.is_empty() {
            return Err(INVALID.into());
        }
        Ok(Self {
            manifest,
            database,
            assets,
        })
    }

    pub fn coverage(&self) -> Coverage {
        self.manifest.coverage()
    }

    // Publish files into a fresh private directory, then switch all relative
    // links in the STAGED shop. Until the SQLite commit the old shop sees no
    // change; a crash can leave an orphan directory but cannot mix versions.
    pub fn prepare(&self, staged: &Path, app_data: &Path) -> Result<Assets, String> {
        let mut db = Connection::open_with_flags(staged, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(sql_error)?;
        check_schema(&db)?;
        let refs = references(&db)?;
        if !refs.keys().eq(self.manifest.files.iter().map(|f| &f.path)) {
            return Err("Recovery inventory does not match the database references.".into());
        }
        for entry in &self.manifest.files {
            if let Status::Included(content) = &entry.status {
                check_hash(&refs[&entry.path], content, &entry.path)?;
            }
        }

        let name = format!("recovered-{:016x}", OsRng.next_u64());
        let dir = app_data.join(&name);
        fs::create_dir_all(app_data).map_err(file_error)?;
        fs::create_dir(&dir).map_err(file_error)?;
        let assets = Assets {
            dir,
            committed: false,
        };
        backup_security::restrict_dir(&assets.dir)?;
        let tx = db.transaction().map_err(sql_error)?;
        tx.execute_batch(
            "CREATE TEMP TABLE remap(original TEXT PRIMARY KEY, target TEXT NOT NULL)",
        )
        .map_err(sql_error)?;
        for (index, entry) in self.manifest.files.iter().enumerate() {
            if matches!(entry.status, Status::External) {
                continue;
            }
            // Even missing files get fresh names so stale local files cannot
            // accidentally stand in for a missing proof or stitch pattern.
            let ext = Path::new(&entry.path)
                .extension()
                .and_then(|s| s.to_str())
                .filter(|s| {
                    !s.is_empty() && s.len() <= 16 && s.bytes().all(|b| b.is_ascii_alphanumeric())
                })
                .unwrap_or("bin");
            let leaf = format!("{index}.{ext}");
            if let Some(bytes) = self.assets[index] {
                let mut options = File::options();
                options.create_new(true).write(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    options.mode(0o600);
                }
                let mut file = options.open(assets.dir.join(&leaf)).map_err(file_error)?;
                file.write_all(bytes)
                    .and_then(|_| file.sync_all())
                    .map_err(file_error)?;
            }
            tx.execute(
                "INSERT INTO temp.remap VALUES (?1, ?2)",
                [&entry.path, &format!("{name}/{leaf}")],
            )
            .map_err(sql_error)?;
        }
        #[cfg(unix)]
        for path in [assets.dir.as_path(), app_data] {
            File::open(path)
                .and_then(|d| d.sync_all())
                .map_err(file_error)?;
        }
        for (table, column, _, filter) in LINKS {
            let sql = format!(
                "UPDATE {table} SET {column}=(SELECT target FROM temp.remap WHERE original={table}.{column})
                 WHERE {filter} AND {column} COLLATE BINARY IN (SELECT original FROM temp.remap)"
            );
            tx.execute(&sql, []).map_err(sql_error)?;
        }
        tx.commit().map_err(sql_error)?;
        Ok(assets)
    }
}

fn file_error(e: io::Error) -> String {
    format!("Could not stage recovery files: {e}. Nothing was replaced.")
}

pub(super) struct Assets {
    dir: PathBuf,
    committed: bool,
}

impl Assets {
    pub fn commit(mut self) {
        self.committed = true;
    }
}

impl Drop for Assets {
    fn drop(&mut self) {
        if !self.committed {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

#[cfg(test)]
#[path = "recovery_tests.rs"]
mod tests;
