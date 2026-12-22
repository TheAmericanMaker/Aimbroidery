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
    let conn =
        rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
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
    fs::write(data.join("vault/file-backup.approval"), b"local only").unwrap();
    fs::write(data.join("vault/vault.key"), KEY_A).unwrap();
    fs::write(data.join("images/logo.png"), b"PNG").unwrap();
    make_db(
        &db.join(DB_FILENAME),
        &[("smtp_password", CIPHERTEXT_UNDER_KEY_A)],
    );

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
    assert!(
        fs::metadata(db.join("embroidery_shop.db-wal"))
            .unwrap()
            .len()
            > 0
    );

    let zip_path = root.join("backup.zip");
    write_full_backup(&data, &db, &zip_path).unwrap();

    let names = zip_names(&zip_path);
    assert!(
        !names
            .iter()
            .any(|n| n.ends_with("-wal") || n.ends_with("-shm")),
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
fn export_same_dir_ships_no_working_or_vault_files() {
    // Windows/macOS: AppData and the database dir are the same folder.
    let root = temp_root("export_same_dir");
    let data = root.join("app");
    fs::create_dir_all(data.join("vault")).unwrap();
    fs::write(data.join("vault/vault.key"), KEY_A).unwrap();
    make_db(&data.join(DB_FILENAME), &[("shop_name", "Synthetic")]);
    let zip_path = root.join("backup.zip");

    write_full_backup(&data, &data, &zip_path).unwrap();

    let names = zip_names(&zip_path);
    assert_eq!(names, vec![DB_FILENAME.to_string()], "{names:?}");
}

#[test]
fn export_fails_rather_than_shipping_a_non_database() {
    let (root, data, db) = layout("export_corrupt");
    fs::write(db.join(DB_FILENAME), b"not a sqlite file").unwrap();
    let zip_path = root.join("backup.zip");
    fs::write(&zip_path, b"previous backup").unwrap();
    let err = write_full_backup(&data, &db, &zip_path).unwrap_err();
    assert!(err.contains("database"), "{err}");
    assert_eq!(fs::read(&zip_path).unwrap(), b"previous backup");
}

#[test]
fn staged_restore_rejects_an_unrelated_sqlite_database() {
    let (root, _, _) = layout("not_shop");
    rusqlite::Connection::open(root.join(DB_FILENAME))
        .unwrap()
        .execute_batch("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)")
        .unwrap();
    let err = crate::backup_security::prepare_staged_database(&root, &DB_FILES, None).unwrap_err();
    assert!(err.contains("settings"), "{err}");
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

// ── Restore: vault key and credentials ──────────────────────────────────────

use crate::backup_security::VaultKeyOutcome;

fn write_key(data: &Path, key: &[u8]) {
    fs::create_dir_all(data.join("vault")).unwrap();
    fs::write(data.join("vault/vault.key"), key).unwrap();
}

fn db_bytes(rows: &[(&str, &str)]) -> Vec<u8> {
    let dir = temp_root("db_bytes");
    let path = dir.join("x.db");
    make_db(&path, rows);
    // Fold the WAL into the main file so the bytes stand alone.
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;")
        .unwrap();
    fs::read(&path).unwrap()
}

/// The single `backups/pre-restore-*` snapshot dir under AppData.
fn pre_restore_dir(data: &Path) -> PathBuf {
    fs::read_dir(data.join("backups"))
        .unwrap()
        .filter_map(|e| e.ok())
        .find(|e| e.file_name().to_string_lossy().starts_with("pre-restore-"))
        .expect("pre-restore snapshot dir")
        .path()
}

#[test]
fn a_zip_cannot_install_file_upload_consent() {
    let (root, data, db) = layout("restore_no_consent");
    let zip = root.join("backup.zip");
    let archive_db = db_bytes(&[("cloud_backup_scope", "files")]);
    build_zip(
        &zip,
        &[
            (DB_FILENAME, &archive_db),
            ("vault/file-backup.approval", b"not consent"),
            ("images/photo.png", b"photo"),
        ],
    );
    let report = restore_full_backup(&data, &db, &zip).unwrap();
    assert!(report.database_restored);
    assert_eq!(fs::read(data.join("images/photo.png")).unwrap(), b"photo");
    assert!(!data.join("vault/file-backup.approval").exists());
}

#[test]
fn restore_keeps_the_matching_local_key_and_needs_no_reentry() {
    // Same machine: back up, then restore its own backup.
    let (root, data, db) = layout("restore_same_key");
    write_key(&data, &KEY_A);
    make_db(
        &db.join(DB_FILENAME),
        &[
            ("smtp_password", CIPHERTEXT_UNDER_KEY_A),
            ("shop_name", "Synthetic"),
        ],
    );
    let zip_path = root.join("backup.zip");
    write_full_backup(&data, &db, &zip_path).unwrap();

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    assert_eq!(fs::read(data.join("vault/vault.key")).unwrap(), KEY_A);
    assert!(report.database_restored);
    assert_eq!(report.vault_key, VaultKeyOutcome::KeptLocal);
    assert!(report.credentials_checked);
    assert!(report.credentials_needing_reentry.is_empty(), "{report:?}");
    assert_eq!(
        read_setting(&db.join(DB_FILENAME), "smtp_password").as_deref(),
        Some(CIPHERTEXT_UNDER_KEY_A)
    );
}

#[test]
fn restore_on_another_machine_reports_reentry_and_keeps_that_machines_key() {
    let (root, data, db) = layout("restore_foreign");
    write_key(&data, &KEY_B);
    make_db(&db.join(DB_FILENAME), &[("shop_name", "Old Local")]);
    let zip_path = root.join("backup.zip");
    let backup_db = db_bytes(&[
        ("smtp_password", CIPHERTEXT_UNDER_KEY_A),
        ("shop_name", "Synthetic Stitches"),
    ]);
    build_zip(
        &zip_path,
        &[(DB_FILENAME, &backup_db), ("images/logo.png", b"PNG")],
    );

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    // This machine's key is untouched; nothing is deleted.
    assert_eq!(fs::read(data.join("vault/vault.key")).unwrap(), KEY_B);
    assert_eq!(report.vault_key, VaultKeyOutcome::KeptLocal);
    assert!(report.credentials_checked);
    assert_eq!(
        report.credentials_needing_reentry,
        vec!["smtp_password".to_string()]
    );
    // The restored data is applied; the unreadable value is left as-is.
    let live = db.join(DB_FILENAME);
    assert_eq!(
        read_setting(&live, "shop_name").as_deref(),
        Some("Synthetic Stitches")
    );
    assert_eq!(
        read_setting(&live, "smtp_password").as_deref(),
        Some(CIPHERTEXT_UNDER_KEY_A)
    );
}

#[test]
fn legacy_backup_key_is_applied_together_with_its_database() {
    let (root, data, db) = layout("restore_legacy_key");
    write_key(&data, &KEY_B);
    make_db(&db.join(DB_FILENAME), &[("shop_name", "Old Local")]);
    let zip_path = root.join("legacy.zip");
    let backup_db = db_bytes(&[("smtp_password", CIPHERTEXT_UNDER_KEY_A)]);
    build_zip(
        &zip_path,
        &[(DB_FILENAME, &backup_db), ("vault/vault.key", &KEY_A)],
    );

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    assert_eq!(fs::read(data.join("vault/vault.key")).unwrap(), KEY_A);
    assert_eq!(report.vault_key, VaultKeyOutcome::RestoredFromBackup);
    assert!(report.credentials_needing_reentry.is_empty(), "{report:?}");
    // The replaced key is kept with the replaced database for recovery.
    assert_eq!(
        fs::read(pre_restore_dir(&data).join("vault/vault.key")).unwrap(),
        KEY_B
    );
}

#[test]
fn legacy_backup_key_without_a_database_does_not_replace_the_local_key() {
    // e.g. an old Linux backup (issue #25): key and images, no database.
    let (root, data, db) = layout("restore_legacy_nodb");
    write_key(&data, &KEY_A);
    make_db(
        &db.join(DB_FILENAME),
        &[("smtp_password", CIPHERTEXT_UNDER_KEY_A)],
    );
    let zip_path = root.join("legacy-linux.zip");
    build_zip(
        &zip_path,
        &[("vault/vault.key", &KEY_B), ("images/logo.png", b"PNG")],
    );

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    assert_eq!(fs::read(data.join("vault/vault.key")).unwrap(), KEY_A);
    assert!(!report.database_restored);
    assert_eq!(report.vault_key, VaultKeyOutcome::IgnoredBackupKey);
    // Neither the database nor the key changed, so the live database is not
    // even opened (no -wal/-shm appear next to it).
    assert!(!report.credentials_checked);
    assert!(report.credentials_needing_reentry.is_empty(), "{report:?}");
    assert!(!db.join("embroidery_shop.db-shm").exists());
    assert!(!db.join("embroidery_shop.db-wal").exists());
    assert_eq!(
        read_setting(&db.join(DB_FILENAME), "smtp_password").as_deref(),
        Some(CIPHERTEXT_UNDER_KEY_A)
    );
    assert_eq!(fs::read(data.join("images/logo.png")).unwrap(), b"PNG");
}

#[test]
fn legacy_backup_key_is_installed_when_this_machine_has_none() {
    let (root, data, db) = layout("restore_legacy_fresh");
    let zip_path = root.join("legacy.zip");
    let backup_db = db_bytes(&[("smtp_password", CIPHERTEXT_UNDER_KEY_A)]);
    build_zip(
        &zip_path,
        &[(DB_FILENAME, &backup_db), ("vault/vault.key", &KEY_A)],
    );

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    assert_eq!(fs::read(data.join("vault/vault.key")).unwrap(), KEY_A);
    assert_eq!(report.vault_key, VaultKeyOutcome::RestoredFromBackup);
    assert!(report.credentials_needing_reentry.is_empty(), "{report:?}");
}

#[test]
fn legacy_backup_with_the_same_key_keeps_the_local_key_in_place() {
    let (root, data, db) = layout("restore_legacy_same");
    write_key(&data, &KEY_A);
    make_db(&db.join(DB_FILENAME), &[]);
    let zip_path = root.join("legacy.zip");
    let backup_db = db_bytes(&[("smtp_password", CIPHERTEXT_UNDER_KEY_A)]);
    build_zip(
        &zip_path,
        &[(DB_FILENAME, &backup_db), ("vault/vault.key", &KEY_A)],
    );

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    assert_eq!(report.vault_key, VaultKeyOutcome::KeptLocal);
    assert!(report.credentials_needing_reentry.is_empty(), "{report:?}");
    assert!(!pre_restore_dir(&data).join("vault/vault.key").exists());
}

#[test]
fn restore_without_any_key_reports_every_encrypted_credential() {
    let (root, data, db) = layout("restore_no_key");
    let zip_path = root.join("backup.zip");
    let backup_db = db_bytes(&[
        ("smtp_password", CIPHERTEXT_UNDER_KEY_A),
        ("imap_password", CIPHERTEXT_UNDER_KEY_A),
        ("shop_name", "Synthetic"),
        ("empty_secret", ""),
    ]);
    build_zip(&zip_path, &[(DB_FILENAME, &backup_db)]);

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    assert_eq!(report.vault_key, VaultKeyOutcome::None);
    assert_eq!(
        report.credentials_needing_reentry,
        vec!["imap_password".to_string(), "smtp_password".to_string()]
    );
    assert!(!data.join("vault/vault.key").exists());
}

#[test]
fn restore_without_a_database_anywhere_skips_the_credential_check() {
    let (root, data, db) = layout("restore_no_db");
    let zip_path = root.join("images-only.zip");
    build_zip(&zip_path, &[("images/logo.png", b"PNG")]);

    let report = restore_full_backup(&data, &db, &zip_path).unwrap();

    assert!(!report.database_restored);
    assert!(!report.credentials_checked);
    assert!(report.credentials_needing_reentry.is_empty());
}

#[cfg(unix)]
#[test]
fn restore_leaves_key_and_database_owner_only() {
    use std::os::unix::fs::PermissionsExt;
    let (root, data, db) = layout("restore_modes");
    let zip_path = root.join("legacy.zip");
    let backup_db = db_bytes(&[("smtp_password", CIPHERTEXT_UNDER_KEY_A)]);
    build_zip(
        &zip_path,
        &[(DB_FILENAME, &backup_db), ("vault/vault.key", &KEY_A)],
    );

    restore_full_backup(&data, &db, &zip_path).unwrap();

    assert_eq!(mode(&data.join("vault/vault.key")), 0o600);
    assert_eq!(mode(&data.join("vault")), 0o700);
    assert_eq!(mode(&db.join(DB_FILENAME)), 0o600);

    // A kept local key that was readable by others is tightened too.
    let (root2, data2, db2) = layout("restore_modes_local");
    write_key(&data2, &KEY_A);
    fs::set_permissions(
        data2.join("vault/vault.key"),
        fs::Permissions::from_mode(0o644),
    )
    .unwrap();
    let zip2 = root2.join("b.zip");
    build_zip(&zip2, &[(DB_FILENAME, &backup_db)]);
    restore_full_backup(&data2, &db2, &zip2).unwrap();
    assert_eq!(mode(&data2.join("vault/vault.key")), 0o600);
    assert_eq!(mode(&db2.join(DB_FILENAME)), 0o600);
}

// ── Restore: database validation and WAL handling ───────────────────────────

#[test]
fn restore_refuses_a_backup_whose_database_is_not_sqlite_and_changes_nothing() {
    let (root, data, db) = layout("restore_garbage_db");
    write_key(&data, &KEY_A);
    make_db(&db.join(DB_FILENAME), &[("shop_name", "Live")]);
    fs::write(data.join("images/logo.png"), b"OLD-PNG").unwrap();
    let zip_path = root.join("bad.zip");
    build_zip(
        &zip_path,
        &[
            (DB_FILENAME, b"this is not a database"),
            ("images/logo.png", b"NEW-PNG"),
        ],
    );

    let err = restore_full_backup(&data, &db, &zip_path).unwrap_err();

    assert!(err.contains("database"), "{err}");
    assert_eq!(
        read_setting(&db.join(DB_FILENAME), "shop_name").as_deref(),
        Some("Live")
    );
    assert_eq!(fs::read(data.join("images/logo.png")).unwrap(), b"OLD-PNG");
    assert_eq!(fs::read(data.join("vault/vault.key")).unwrap(), KEY_A);
    for dir in [&data, &db] {
        let leftovers: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with('.'))
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }
}

/// An archive as written by 1.1.3 and earlier on Windows/macOS: raw copies of
/// the database file and its WAL taken while the app had them open.
fn legacy_raw_copy_archive(zip_path: &Path) {
    let src = temp_root("legacy_src");
    let db_path = src.join(DB_FILENAME);
    make_db(&db_path, &[("shop_name", "Before WAL")]);
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute_batch(
        "PRAGMA wal_autocheckpoint=0;
         INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_name', 'Only In WAL');",
    )
    .unwrap();
    let db_raw = fs::read(&db_path).unwrap();
    let wal_raw = fs::read(src.join("embroidery_shop.db-wal")).unwrap();
    assert!(!wal_raw.is_empty());
    build_zip(
        zip_path,
        &[
            (DB_FILENAME, &db_raw),
            ("embroidery_shop.db-wal", &wal_raw),
            ("embroidery_shop.db-shm", b"stale shared-memory index"),
        ],
    );
    drop(conn);
}

#[test]
fn legacy_wal_is_folded_into_the_restored_database_and_shm_is_never_applied() {
    let (root, data, db) = layout("restore_legacy_wal");
    make_db(&db.join(DB_FILENAME), &[("shop_name", "Live")]);
    let zip_path = root.join("legacy-win.zip");
    legacy_raw_copy_archive(&zip_path);

    restore_full_backup(&data, &db, &zip_path).unwrap();

    assert!(!db.join("embroidery_shop.db-shm").exists());
    assert!(!db.join("embroidery_shop.db-wal").exists());
    assert_eq!(
        read_setting(&db.join(DB_FILENAME), "shop_name").as_deref(),
        Some("Only In WAL")
    );
}

#[cfg(unix)]
#[test]
fn pre_restore_snapshots_are_owner_only() {
    let (root, data, db) = layout("restore_snapshot_modes");
    write_key(&data, &KEY_B);
    make_db(&db.join(DB_FILENAME), &[("shop_name", "Live")]);
    let zip_path = root.join("legacy.zip");
    let backup_db = db_bytes(&[("shop_name", "Restored")]);
    build_zip(
        &zip_path,
        &[(DB_FILENAME, &backup_db), ("vault/vault.key", &KEY_A)],
    );

    restore_full_backup(&data, &db, &zip_path).unwrap();

    // Old key (AppData snapshot) and old database (database-dir snapshot).
    assert_eq!(mode(&pre_restore_dir(&data)), 0o700);
    let db_snapshot = fs::read_dir(&db)
        .unwrap()
        .filter_map(|e| e.ok())
        .find(|e| e.file_name().to_string_lossy().starts_with(".pre-restore-"))
        .expect("database snapshot dir")
        .path();
    assert_eq!(mode(&db_snapshot), 0o700);
}

// ── Rollback reporting ───────────────────────────────────────────────────────

#[test]
fn rollback_restores_snapshots_and_reports_success() {
    let root = temp_root("rollback_ok");
    let live = root.join("live.txt");
    let snapshot = root.join("snap.txt");
    let created = root.join("new.txt");
    fs::write(&live, b"NEW").unwrap();
    fs::write(&snapshot, b"OLD").unwrap();
    fs::write(&created, b"ADDED").unwrap();
    let applied = AppliedSwap {
        overwritten: vec![(live.clone(), snapshot.clone())],
        created: vec![created.clone()],
    };

    assert!(applied.roll_back().is_empty());
    assert_eq!(fs::read(&live).unwrap(), b"OLD");
    assert!(!created.exists());
}

#[test]
fn rollback_that_cannot_restore_a_file_says_so_and_keeps_the_live_copy() {
    let root = temp_root("rollback_fail");
    let live = root.join("live.txt");
    fs::write(&live, b"NEW").unwrap();
    let applied = AppliedSwap {
        overwritten: vec![(live.clone(), root.join("missing-snapshot.txt"))],
        created: vec![],
    };

    let failures = applied.roll_back();

    assert_eq!(failures.len(), 1, "{failures:?}");
    // The file in place is not deleted just because its snapshot is gone.
    assert_eq!(fs::read(&live).unwrap(), b"NEW");

    let msg = rollback_error("disk full", &failures, &root.join("backups/pre-restore-1"));
    assert!(msg.contains("disk full"), "{msg}");
    assert!(msg.contains("could not be fully rolled back"), "{msg}");
    assert!(msg.contains("pre-restore-1"), "{msg}");
    assert_eq!(
        rollback_error("disk full", &[], &root),
        "Restore failed and was rolled back: disk full"
    );
}
