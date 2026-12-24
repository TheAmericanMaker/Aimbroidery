//! All fixtures are synthetic; no profile or provider is involved.
use super::*;
use crate::cloud_backup::{apply_download, Download};
use crate::DB_FILENAME;

const STITCH: &[u8] = b"fictional approved stitch bytes";

fn fixture() -> backup_security::SnapshotDir {
    let temp = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let db = Connection::open(temp.0.join("snapshot.db")).unwrap();
    db.execute_batch(include_str!("../../test-data/upgrade/sqlite-v1.1.3.sql"))
        .unwrap();
    db.execute(
        "UPDATE design_files SET file_hash=?1 WHERE id=2",
        [Content::measure(STITCH).sha256],
    )
    .unwrap();
    fs::create_dir_all(temp.0.join("designs/2")).unwrap();
    fs::write(temp.0.join("designs/2/cup.pes"), STITCH).unwrap();
    temp
}

fn build(dir: &Path) -> Result<Vec<u8>, String> {
    pack(&dir.join("snapshot.db"), dir).map(|(bytes, _)| bytes)
}

fn changed_manifest(bytes: &[u8], change: impl FnOnce(&mut Manifest)) -> Vec<u8> {
    let (body, trailer) = bytes.split_last_chunk::<4>().unwrap();
    let (payload, json) = body.split_at(body.len() - u32::from_le_bytes(*trailer) as usize);
    let mut manifest: Manifest = serde_json::from_slice(json).unwrap();
    change(&mut manifest);
    let json = serde_json::to_vec(&manifest).unwrap();
    [payload, &json, &(json.len() as u32).to_le_bytes()].concat()
}

#[test]
fn business_logo_is_recovered_or_reported_without_rewriting_other_settings() {
    for present in [true, false] {
        let temp = fixture();
        let logo = "images/shop-logo.png";
        let db = Connection::open(temp.0.join("snapshot.db")).unwrap();
        for key in ["business_logo_path", "business_name"] {
            db.execute(
                "INSERT OR REPLACE INTO settings(key, value) VALUES (?1, ?2)",
                [key, logo],
            )
            .unwrap();
        }
        drop(db);
        if present {
            fs::create_dir_all(temp.0.join("images")).unwrap();
            fs::write(temp.0.join(logo), b"incoming logo").unwrap();
        }
        let bytes = build(&temp.0).unwrap();
        let coverage = Package::parse(&bytes).unwrap().coverage();
        assert_eq!(coverage.included, if present { 2 } else { 1 });
        assert_eq!(coverage.missing.iter().any(|p| p == logo), !present);
        let target = temp.0.join("target");
        fs::create_dir_all(target.join("images")).unwrap();
        fs::write(target.join(logo), b"previous logo").unwrap();
        let live = Connection::open(target.join(DB_FILENAME)).unwrap();
        live.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE marker(v)")
            .unwrap();
        apply_download(&Download(bytes), &target, &target).unwrap();
        let setting = |key: &str| {
            live.query_row("SELECT value FROM settings WHERE key=?1", [key], |row| {
                row.get::<_, String>(0)
            })
            .unwrap()
        };
        let restored = setting("business_logo_path");
        assert!(restored.starts_with("recovered-"));
        assert_eq!(setting("business_name"), logo);
        assert_eq!(fs::read(target.join(logo)).unwrap(), b"previous logo");
        assert_eq!(target.join(&restored).exists(), present);
        if present {
            assert_eq!(fs::read(target.join(restored)).unwrap(), b"incoming logo");
        }
    }
}

#[test]
fn historical_files_survive_without_the_original_shop() {
    let temp = fixture();
    let files: [(&str, &[u8]); 5] = [
        ("designs/1/eagle.dst", b"retired stitch version"),
        ("designs/2/cup.pes", STITCH),
        ("images/designs/1/eagle.png", b"design artwork"),
        ("proofs/eagle.pdf", b"approved proof"),
        ("sewouts/1.jpg", b"sew-out photograph"),
    ];
    for (name, bytes) in files {
        let path = temp.0.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    fs::write(temp.0.join("images/private.png"), b"unlinked").unwrap();
    Connection::open(temp.0.join("snapshot.db"))
        .unwrap()
        .execute(
            "UPDATE design_files SET is_active=0, file_hash=?1 WHERE id=1",
            [Content::measure(files[0].1).sha256],
        )
        .unwrap();
    let bytes = build(&temp.0).unwrap();
    drop(temp);
    let coverage = Package::parse(&bytes).unwrap().coverage();
    assert_eq!(coverage.included, files.len());
    assert!(coverage.missing.is_empty() && coverage.external.is_empty());

    let target = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let live = Connection::open(target.0.join(DB_FILENAME)).unwrap();
    live.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE marker(v)")
        .unwrap();
    apply_download(&Download(bytes), &target.0, &target.0).unwrap();
    let read = |sql: &str| {
        let path: String = live.query_row(sql, [], |row| row.get(0)).unwrap();
        assert!(path.starts_with("recovered-"));
        fs::read(target.0.join(path)).unwrap()
    };
    let queries = [
        "SELECT file_path FROM design_files WHERE id=1 AND is_active=0",
        "SELECT file_path FROM design_files WHERE id=2",
        "SELECT file_path FROM images WHERE id=1",
        "SELECT proof_file_path FROM design_approvals WHERE id=1",
        "SELECT photo_path FROM sew_outs WHERE id=1",
    ];
    for (query, (_, expected)) in queries.into_iter().zip(files) {
        assert_eq!(read(query), expected);
    }
    // The legacy direct photo link and gallery share one file.
    assert_eq!(read("SELECT file_path FROM images WHERE id=2"), files[4].1);
}

#[test]
fn refuses_a_stitch_file_that_changed_after_import() {
    let temp = fixture();
    fs::write(temp.0.join("designs/2/cup.pes"), b"wrong version").unwrap();
    assert!(build(&temp.0).unwrap_err().contains("recorded SHA-256"));
}

#[test]
fn excludes_vault_working_folders_and_absolute_links_and_rejects_unsafe_paths() {
    for path in [
        "C:\\designs\\link.dst",
        "/designs/outside",
        "vault/vault.key",
        "backups/a.db",
    ] {
        assert!(!files::managed(path).unwrap());
    }
    for path in [
        "designs/../vault/vault.key",
        "images//logo",
        "images/./a",
        "images/x:stream",
        "images/NUL.png",
        "images/a\\b",
        "images/a\0b",
    ] {
        assert!(files::managed(path).is_err(), "{path}");
    }
    assert!(files::managed("images/東京 1.png").unwrap());
}

#[cfg(unix)]
#[test]
fn never_follows_aliases_into_the_vault() {
    use std::os::unix::fs::symlink;
    for alias in ["leaf", "parent", "hardlink"] {
        let temp = fixture();
        let vault = temp.0.join("vault");
        fs::create_dir(&vault).unwrap();
        let secret = vault.join("cup.pes");
        fs::write(&secret, STITCH).unwrap(); // matching hash is not permission
        let target = temp.0.join("designs/2/cup.pes");
        fs::remove_file(&target).unwrap();
        match alias {
            "leaf" => symlink(&secret, target).unwrap(),
            "parent" => {
                let parent = target.parent().unwrap();
                fs::remove_dir(parent).unwrap();
                symlink(vault, parent).unwrap();
            }
            _ => fs::hard_link(&secret, target).unwrap(),
        }
        assert!(
            build(&temp.0).unwrap_err().contains("safely read"),
            "{alias}"
        );
    }
}

#[test]
fn rejects_corrupt_content_duplicate_entries_and_bad_lengths() {
    let temp = fixture();
    let bytes = build(&temp.0).unwrap();
    let pkg = Package::parse(&bytes).unwrap();
    for offset in [MAGIC.len(), MAGIC.len() + pkg.database.len()] {
        let mut bad = bytes.clone();
        bad[offset] ^= 1;
        assert!(matches!(Package::parse(&bad), Err(e) if e.contains("SHA-256")));
    }
    let duplicate = changed_manifest(&bytes, |m| m.files[1].path = m.files[0].path.clone());
    let oversized = changed_manifest(&bytes, |m| m.database.size = usize::MAX);
    let mut bad_length = bytes.clone();
    bad_length.extend_from_slice(&u32::MAX.to_le_bytes());
    for bad in [&duplicate, &oversized, &bad_length] {
        assert!(Package::parse(bad).is_err());
    }
    assert!(Package::parse(&bytes[..bytes.len() - 1]).is_err());
}

#[test]
fn inventory_is_derived_again_from_the_database_not_trusted_from_json() {
    let temp = fixture();
    let bytes = build(&temp.0).unwrap();
    let omitted = changed_manifest(&bytes, |m| {
        m.files.retain(|e| !matches!(e.status, Status::Missing))
    });
    let live = Connection::open(temp.0.join(DB_FILENAME)).unwrap();
    live.execute_batch("CREATE TABLE marker(v); INSERT INTO marker VALUES(42)")
        .unwrap();
    let error = apply_download(&Download(omitted), &temp.0, &temp.0);
    assert!(matches!(error, Err(e) if e.contains("inventory")));
    assert_eq!(
        live.query_row("SELECT v FROM marker", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        42
    );
}

#[test]
fn a_matching_manifest_hash_cannot_override_the_database_hash() {
    let temp = fixture();
    let mut bytes = build(&temp.0).unwrap();
    let start = MAGIC.len() + Package::parse(&bytes).unwrap().database.len();
    bytes[start] ^= 1;
    let altered = changed_manifest(&bytes, |m| {
        for file in &mut m.files {
            if let Status::Included(content) = &mut file.status {
                *content = Content::measure(&bytes[start..start + STITCH.len()]);
            }
        }
    });
    assert!(Package::parse(&altered).is_ok());
    let result = apply_download(&Download(altered), &temp.0, &temp.0);
    assert!(matches!(result, Err(e) if e.contains("recorded SHA-256")));
}

#[test]
fn failed_replacement_discards_new_assets_and_preserves_the_previous_shop() {
    let temp = fixture();
    let bytes = build(&temp.0).unwrap();
    let target = temp.0.join("target");
    fs::create_dir(&target).unwrap();
    let path = target.join(DB_FILENAME);
    fs::write(&path, b"not a valid SQLite destination").unwrap();
    assert!(apply_download(&Download(bytes), &target, &target).is_err());
    assert_eq!(fs::read(path).unwrap(), b"not a valid SQLite destination");
    assert!(!fs::read_dir(target).unwrap().any(|entry| entry
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with("recovered-")));
}

#[test]
fn postgres_preference_refuses_to_package_a_dormant_local_shop() {
    let temp = fixture();
    Connection::open(temp.0.join("snapshot.db"))
        .unwrap()
        .execute(
            "UPDATE settings SET value='postgres' WHERE key='db_backend'",
            [],
        )
        .unwrap();
    assert!(build(&temp.0).unwrap_err().contains("PostgreSQL"));
}
