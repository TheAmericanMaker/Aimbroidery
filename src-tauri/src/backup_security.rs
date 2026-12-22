//! Credential protection and database consistency for full backups.
//!
//! GHSA-72fj-j5w2-7m8m: the credential vault key (`vault/vault.key` in
//! AppData) used to be zipped into every full backup, so the backup file
//! alone could decrypt stored credentials. Full backups now leave the key out
//! (see `VAULT_DIR`). A restore keeps the machine's own key and reports any
//! stored credential the effective key cannot decrypt, so the user is told to
//! re-enter it instead of the app silently using unreadable ciphertext.
//!
//! Older backups that do contain a key still restore (see
//! `decide_vault_key`).

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// AppData-relative directory that holds the credential vault key.
pub(crate) const VAULT_DIR: &str = "vault";
/// AppData-relative path of the credential vault key.
pub(crate) const VAULT_KEY_PATH: &str = "vault/vault.key";
/// Prefix of a locally encrypted settings value (`src/lib/localEncryption.ts`).
const ENC_PREFIX: &str = "enc:v1:";
const IV_BYTES: usize = 12;
const TAG_BYTES: usize = 16;

/// What a restore did with the credential vault key.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum VaultKeyOutcome {
    /// The backup had no key (or the same key): this machine's key was kept.
    KeptLocal,
    /// An older backup's key was put in place (the replaced local key, if
    /// any, is kept in the pre-restore snapshot).
    RestoredFromBackup,
    /// An older backup had a key but no database, so its key was not applied:
    /// this machine's key still belongs to this machine's database.
    IgnoredBackupKey,
    /// Neither the backup nor this machine has a key. The app creates a new
    /// one on next start.
    None,
}

/// Returned to the frontend after a successful full-backup restore.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReport {
    /// The backup contained a database and it replaced the live one.
    pub database_restored: bool,
    pub vault_key: VaultKeyOutcome,
    /// True when the restored database's credentials were checked against
    /// the key in effect after the restore. False when the backup had no
    /// database (the live one is left as it was) or its settings were
    /// unreadable (see `warnings`).
    pub credentials_checked: bool,
    /// Settings keys whose encrypted value the effective key cannot decrypt.
    /// Their values are left untouched; the user must re-enter them.
    pub credentials_needing_reentry: Vec<String>,
    /// Non-fatal problems after the restore was applied (e.g. permissions).
    pub warnings: Vec<String>,
}

// ── Permissions ──────────────────────────────────────────────────────────────

/// Owner read/write only (0600) on Unix; no-op elsewhere.
pub(crate) fn restrict_file(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).map_err(|e| {
            format!(
                "Failed to restrict permissions on {}: {}",
                path.display(),
                e
            )
        })?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

/// Owner-only directory (0700) on Unix; no-op elsewhere.
pub(crate) fn restrict_dir(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(|e| {
            format!(
                "Failed to restrict permissions on {}: {}",
                path.display(),
                e
            )
        })?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

/// Create (or truncate) a file that only the owner can read, on Unix.
pub(crate) fn create_private_file(path: &Path) -> Result<fs::File, String> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options
        .open(path)
        .map_err(|e| format!("Failed to create {}: {}", path.display(), e))?;
    // `mode` only applies to new files; tighten an existing one too.
    restrict_file(path)?;
    Ok(file)
}

// ── Database snapshot / validation ───────────────────────────────────────────

/// Write a consistent, self-contained copy of the SQLite database at `src` to
/// `dest` (which must not exist) using `VACUUM INTO`. Committed transactions
/// still in the WAL are included, and the copy needs no -wal/-shm files.
pub(crate) fn snapshot_sqlite(src: &Path, dest: &Path) -> Result<(), String> {
    let conn = rusqlite::Connection::open_with_flags(
        src,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed to open the database for backup: {}", e))?;
    conn.busy_timeout(std::time::Duration::from_secs(10))
        .map_err(|e| format!("Failed to configure the database for backup: {}", e))?;
    conn.execute("VACUUM INTO ?1", [dest.to_string_lossy()])
        .map_err(|e| format!("Failed to snapshot the database for backup: {}", e))?;
    Ok(())
}

/// A private working directory for a database snapshot, removed on drop.
pub(crate) struct SnapshotDir(pub PathBuf);

impl SnapshotDir {
    pub(crate) fn create(parent: &Path) -> Result<Self, String> {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = parent.join(format!(".backup-snapshot-{}-{}", std::process::id(), stamp));
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create snapshot dir: {}", e))?;
        let guard = SnapshotDir(dir);
        restrict_dir(&guard.0)?;
        Ok(guard)
    }
}

impl Drop for SnapshotDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Check the database extracted from a backup and make it self-contained,
/// before anything live is touched. `db_files` is `[db, wal, shm]` names in
/// `db_staging`.
///
/// - A shared-memory index (-shm) is never restored: it describes another
///   process's view of the WAL and SQLite rebuilds it from the WAL.
/// - The database must open and pass `PRAGMA quick_check`, so a damaged or
///   non-SQLite file can't replace a working database.
/// - A WAL from an older backup is checkpointed into the database file, so
///   committed transactions in it are kept and no -wal needs restoring.
/// - The result is made owner-only (Unix) before it is moved live.
///
/// Returns which stored credentials `key` (the key that will be in effect
/// after the restore) can't decrypt; an inner `Err` means the settings could
/// not be read, which is reported but does not block the restore.
pub(crate) fn prepare_staged_database(
    db_staging: &Path,
    db_files: &[&str; 3],
    key: Option<&[u8]>,
) -> Result<CredentialScan, String> {
    let db = db_staging.join(db_files[0]);
    let wal = db_staging.join(db_files[1]);
    let shm = db_staging.join(db_files[2]);
    let remove_shm = || {
        if shm.exists() {
            fs::remove_file(&shm).map_err(|e| format!("Failed to discard {}: {}", db_files[2], e))
        } else {
            Ok(())
        }
    };
    remove_shm()?;

    let damaged = |e: String| {
        format!(
            "The database in this backup is damaged or is not an Aimbroidery database ({}). Nothing was changed.",
            e
        )
    };
    let scan = {
        let conn = rusqlite::Connection::open_with_flags(
            &db,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| damaged(e.to_string()))?;
        let check: String = conn
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .map_err(|e| damaged(e.to_string()))?;
        if check != "ok" {
            return Err(damaged(check));
        }
        conn.prepare("SELECT key, value FROM settings LIMIT 0")
            .map_err(|_| damaged("missing or incompatible settings table".to_string()))?;
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .map_err(|e| damaged(e.to_string()))?;
        credentials_needing_reentry(&conn, key)
    };
    remove_shm()?;
    if wal.exists() {
        let empty = fs::metadata(&wal).map(|m| m.len() == 0).unwrap_or(false);
        if empty {
            fs::remove_file(&wal).map_err(|e| format!("Failed to discard empty WAL: {}", e))?;
        } else {
            restrict_file(&wal)?;
        }
    }
    restrict_file(&db)?;
    Ok(scan)
}

// ── Vault key on restore ─────────────────────────────────────────────────────

/// Decide what happens to a vault key in the extracted backup at `staging`,
/// before anything live is touched. New backups have no key. Older backups
/// (before 1.1.4) do; their key is applied only when it belongs with the data
/// being restored:
///
/// - same bytes as this machine's key: nothing to do (staged copy dropped);
/// - backup has a database: its key is the one that database's credentials
///   were encrypted with, so it is applied (the swap moves this machine's key
///   into the pre-restore snapshot, next to the replaced database);
/// - backup has no database but this machine has a key: the live database
///   stays, so this machine's key stays and the backup's key is dropped;
/// - this machine has no key: the backup's key is applied.
///
/// A key that will be applied is made owner-only before it is moved live.
pub(crate) fn decide_vault_key(
    staging: &Path,
    app_data: &Path,
    backup_has_db: bool,
) -> Result<VaultKeyOutcome, String> {
    // A ZIP may carry an older key, never this workstation's consent to
    // scheduled file uploads. Check the extracted location, not a raw ZIP name.
    match fs::remove_file(staging.join("vault/file-backup.approval")) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Failed to discard archived upload consent: {e}")),
    }
    let staged = staging.join(VAULT_KEY_PATH);
    let live = app_data.join(VAULT_KEY_PATH);
    let live_exists = live.is_file();

    if !staged.exists() {
        return Ok(if live_exists {
            VaultKeyOutcome::KeptLocal
        } else {
            VaultKeyOutcome::None
        });
    }

    let drop_staged = |outcome| {
        fs::remove_file(&staged)
            .map_err(|e| format!("Failed to discard the backup's vault key: {}", e))?;
        Ok(outcome)
    };
    if live_exists {
        let same = matches!((fs::read(&staged), fs::read(&live)), (Ok(a), Ok(b)) if a == b);
        if same {
            return drop_staged(VaultKeyOutcome::KeptLocal);
        }
        if !backup_has_db {
            return drop_staged(VaultKeyOutcome::IgnoredBackupKey);
        }
    }
    restrict_file(&staged)?;
    Ok(VaultKeyOutcome::RestoredFromBackup)
}

// ── Credential check ─────────────────────────────────────────────────────────

/// True when `stored` (an `enc:v1:` settings value) decrypts with `key`.
/// Mirrors `decryptLocal` in `src/lib/localEncryption.ts`: AES-256-GCM,
/// base64(iv[12] || ciphertext || tag[16]), no associated data.
pub(crate) fn decrypts_with(stored: &str, key: &[u8]) -> bool {
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    use base64::Engine;

    let Some(b64) = stored.strip_prefix(ENC_PREFIX) else {
        return false;
    };
    let Ok(raw) = base64::engine::general_purpose::STANDARD.decode(b64) else {
        return false;
    };
    if raw.len() < IV_BYTES + TAG_BYTES {
        return false;
    }
    let Ok(cipher) = Aes256Gcm::new_from_slice(key) else {
        return false;
    };
    let (iv, ciphertext) = raw.split_at(IV_BYTES);
    cipher.decrypt(Nonce::from_slice(iv), ciphertext).is_ok()
}

/// Result of checking stored credentials against a key: the settings keys
/// that need re-entering, or why the settings couldn't be read.
pub(crate) type CredentialScan = Result<Vec<String>, String>;

/// Settings keys whose `enc:v1:` value cannot be decrypted with `key` (all of
/// them when there is no key), sorted. Read-only: values are reported, never
/// changed.
fn credentials_needing_reentry(
    conn: &rusqlite::Connection,
    key: Option<&[u8]>,
) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT key, value FROM settings ORDER BY key")
        .map_err(|e| format!("Failed to read settings: {}", e))?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| format!("Failed to read settings: {}", e))?;
    let mut unreadable = Vec::new();
    for row in rows {
        let (name, value) = row.map_err(|e| format!("Failed to read settings: {}", e))?;
        if !value.starts_with(ENC_PREFIX) {
            continue;
        }
        if !key.is_some_and(|k| decrypts_with(&value, k)) {
            unreadable.push(name);
        }
    }
    Ok(unreadable)
}

/// The key that will be in effect after the restore, for the credential
/// check: the backup's key when it is being applied, otherwise this machine's.
pub(crate) fn effective_vault_key(
    staging: &Path,
    app_data: &Path,
    outcome: VaultKeyOutcome,
) -> Option<Vec<u8>> {
    match outcome {
        VaultKeyOutcome::RestoredFromBackup => fs::read(staging.join(VAULT_KEY_PATH)).ok(),
        VaultKeyOutcome::KeptLocal | VaultKeyOutcome::IgnoredBackupKey => {
            fs::read(app_data.join(VAULT_KEY_PATH)).ok()
        }
        VaultKeyOutcome::None => None,
    }
}

/// After a restore has been applied: tighten permissions on the database and
/// the vault key and build the report. Nothing here can undo the restore, so
/// problems become warnings. `scan` is `None` when the backup had no
/// database (the live database is not reopened; its credentials are as
/// readable as before unless a key was installed where there was none).
pub(crate) fn finish_restore(
    app_data: &Path,
    db_dir: &Path,
    db_files: &[&str],
    scan: Option<CredentialScan>,
    vault_key: VaultKeyOutcome,
) -> RestoreReport {
    let mut warnings = Vec::new();
    let database_restored = scan.is_some();
    let (credentials_checked, credentials_needing_reentry) = match scan {
        Some(Ok(list)) => (true, list),
        Some(Err(e)) => {
            warnings.push(format!("Could not check stored credentials: {}", e));
            (false, Vec::new())
        }
        None => (false, Vec::new()),
    };

    let mut tighten = |result: Result<(), String>| {
        if let Err(e) = result {
            warnings.push(e);
        }
    };
    for name in db_files {
        let path = db_dir.join(name);
        if path.is_file() {
            tighten(restrict_file(&path));
        }
    }
    let key_path = app_data.join(VAULT_KEY_PATH);
    if key_path.is_file() {
        tighten(restrict_file(&key_path));
    }
    let vault_dir = app_data.join(VAULT_DIR);
    if vault_dir.is_dir() {
        tighten(restrict_dir(&vault_dir));
    }

    RestoreReport {
        database_restored,
        vault_key,
        credentials_checked,
        credentials_needing_reentry,
        warnings,
    }
}
