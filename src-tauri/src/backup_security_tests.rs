//! Full-backup credential protection and database consistency (v1.1.4).
//!
//! GHSA-72fj-j5w2-7m8m: full backups used to include `vault/vault.key`, so
//! anyone holding a backup file could decrypt the stored credentials. Backups
//! now leave the key out; restore keeps the local key, reports credentials
//! that must be re-entered, and still accepts older backups that carry a key.
//!
//! All data here is synthetic.

use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn temp_root(tag: &str) -> PathBuf {
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!(
        "aimb_backup_sec_{}_{}_{}",
        tag,
        std::process::id(),
        n
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// AppData and a separate database dir, as on Linux.
fn layout(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
    let root = temp_root(tag);
    let data = root.join("share/app");
    let db = root.join("config/app");
    fs::create_dir_all(data.join("images")).unwrap();
    fs::create_dir_all(&db).unwrap();
    (root, data, db)
}

/// Synthetic key A (bytes 1..=32) and the matching ciphertext of
/// "synthetic-smtp-secret", produced by WebCrypto exactly as
/// `src/lib/localEncryption.ts` does (`enc:v1:` + base64(iv || ct || tag)).
const KEY_A: [u8; 32] = {
    let mut k = [0u8; 32];
    let mut i = 0;
    while i < 32 {
        k[i] = (i + 1) as u8;
        i += 1;
    }
    k
};
const CIPHERTEXT_UNDER_KEY_A: &str =
    "enc:v1:oKGio6SlpqeoqaqryqhTEpXQLm0cI9EGhfUN9zK0wnwsZ4qLgdHE6E1G3wBe3DQIEg==";
const KEY_B: [u8; 32] = [0x5a; 32];

/// Create a SQLite database with a `settings` table holding `rows`.
fn make_db(path: &Path, rows: &[(&str, &str)]) {
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )
    .unwrap();
    for (k, v) in rows {
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            rusqlite::params![k, v],
        )
        .unwrap();
    }
}

fn read_setting(path: &Path, key: &str) -> Option<String> {
    let conn = rusqlite::Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    conn.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        rusqlite::params![key],
        |r| r.get(0),
    )
    .ok()
}

fn zip_names(path: &Path) -> Vec<String> {
    let mut archive = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    (0..archive.len())
        .map(|i| archive.by_index(i).unwrap().name().unwrap().into_owned())
        .collect()
}

fn zip_extract(path: &Path, name: &str, dest: &Path) {
    let mut archive = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    let mut f = archive.by_name(name).unwrap();
    let mut out = Vec::new();
    f.read_to_end(&mut out).unwrap();
    fs::write(dest, out).unwrap();
}

fn build_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let f = fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(f);
    let opts = zip::write::SimpleFileOptions::default();
    for (name, data) in entries {
        zip.start_file(*name, opts).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

#[cfg(unix)]
fn mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

// ── Export ────────────────────────────────────────────────────────────────

#[test]
fn export_leaves_out_the_vault_key() {
    let (root, data, db) = layout("export_nokey");
    fs::create_dir_all(data.join("vault")).unwrap();
    fs::write(data.join("vault/vault.key"), KEY_A).unwrap();
    fs::write(data.join("images/logo.png"), b"PNG").unwrap();
    make_db(&db.join(DB_FILENAME), &[("smtp_password", CIPHERTEXT_UNDER_KEY_A)]);

    let zip_path = root.join("backup.zip");
    write_full_backup(&data, &db, &zip_path).unwrap();

    let names = zip_names(&zip_path);
    assert!(
        !names.iter().any(|n| n.starts_with("vault")),
        "vault key must not be exported: {names:?}"
    );
    assert!(names.contains(&"images/logo.png".to_string()));
    assert!(names.contains(&DB_FILENAME.to_string()));
}

#[test]
fn export_database_is_a_consistent_single_file_snapshot() {
    let (root, data, db) = layout("export_snapshot");
    let db_path = db.join(DB_FILENAME);
    make_db(&db_path, &[]);
    // An open app connection with committed rows still only in the WAL.
    let app_conn = rusqlite::Connection::open(&db_path).unwrap();
    app_conn
        .execute_batch(
            "PRAGMA wal_autocheckpoint=0;
             INSERT INTO settings (key, value) VALUES ('shop_name', 'Synthetic Stitches');",
        )
        .unwrap();
    assert!(fs::metadata(db.join("embroidery_shop.db-wal")).unwrap().len() > 0);

    let zip_path = root.join("backup.zip");
    write_full_backup(&data, &db, &zip_path).unwrap();

    let names = zip_names(&zip_path);
    assert!(
        !names.iter().any(|n| n.ends_with("-wal") || n.ends_with("-shm")),
        "snapshot must be self-contained: {names:?}"
    );
    let extracted = root.join("extracted.db");
    zip_extract(&zip_path, DB_FILENAME, &extracted);
    assert_eq!(
        read_setting(&extracted, "shop_name").as_deref(),
        Some("Synthetic Stitches")
    );
    // The snapshot working dir is cleaned up.
    let leftovers: Vec<_> = fs::read_dir(&db)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with('.'))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");
    drop(app_conn);
}

#[test]
fn export_fails_rather_than_shipping_a_non_database() {
    let (root, data, db) = layout("export_corrupt");
    fs::write(db.join(DB_FILENAME), b"not a sqlite file").unwrap();
    let zip_path = root.join("backup.zip");
    let err = write_full_backup(&data, &db, &zip_path).unwrap_err();
    assert!(err.contains("database"), "{err}");
}

#[cfg(unix)]
#[test]
fn export_zip_is_private_to_the_user() {
    let (root, data, db) = layout("export_mode");
    make_db(&db.join(DB_FILENAME), &[]);
    let zip_path = root.join("backup.zip");
    // Even when overwriting a world-readable file.
    fs::write(&zip_path, b"old").unwrap();
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&zip_path, fs::Permissions::from_mode(0o644)).unwrap();
    }
    write_full_backup(&data, &db, &zip_path).unwrap();
    assert_eq!(mode(&zip_path), 0o600);
}
