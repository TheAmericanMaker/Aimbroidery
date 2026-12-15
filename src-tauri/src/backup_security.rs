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
    /// False when the database could not be inspected (e.g. no local SQLite
    /// database because PostgreSQL is in use).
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
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|e| format!("Failed to restrict permissions on {}: {}", path.display(), e))?;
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
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("Failed to restrict permissions on {}: {}", path.display(), e))?;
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
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create snapshot dir: {}", e))?;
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
