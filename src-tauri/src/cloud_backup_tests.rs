//! Exercise the locked SDK against loopback only. Never use a provider or a real profile.
use super::*;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;

#[tokio::test]
async fn never_uses_a_custom_endpoint_or_static_fallback_for_an_aws_login() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let request: ListBackupsRequest = serde_json::from_value(serde_json::json!({
        "endpoint": format!("http://{}", listener.local_addr().unwrap()),
        "aws_profile": "shop-test", "bucket": "test-bucket", "region": "us-east-1",
        "access_key": "stale", "secret_key": "stale", "prefix": "shop/"
    }))
    .unwrap();
    let result = tokio::time::timeout(Duration::from_secs(2), cloud_backup_list(request)).await;
    assert!(matches!(result, Ok(Err(message)) if message.contains("AWS login")));
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[tokio::test]
async fn discovers_legacy_objects_on_a_local_store() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}", server.local_addr().unwrap());
    let store = std::thread::spawn(move || {
        let (mut stream, _) = server.accept().unwrap();
        let mut lines = BufReader::new(&stream).lines();
        assert!(lines.next().unwrap().unwrap().contains("prefix=shop%2F"));
        let body = "<ListBucketResult><Contents><Key>shop/old.db.enc</Key><Size>123</Size></Contents><Contents><Key>shop/other.zip</Key></Contents><Contents><Key>shop/new.recovery.enc</Key><Size>400</Size></Contents></ListBucketResult>";
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
    });
    let entries = cloud_backup_list(ListBackupsRequest {
        endpoint,
        region: "us-east-1".into(),
        bucket: "test-bucket".into(),
        access_key: "test".into(),
        secret_key: "test".into(),
        aws_profile: None,
        prefix: "shop/".into(),
    })
    .await
    .unwrap();
    store.join().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].key, "shop/old.db.enc");
    assert_eq!(entries[1].key, "shop/new.recovery.enc");
}

#[tokio::test]
async fn deadline_also_covers_a_stalled_body() {
    let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let request = DownloadRequest {
        endpoint: format!("http://{}", server.local_addr().unwrap()),
        region: "us-east-1".into(),
        bucket: "test-bucket".into(),
        access_key: "test".into(),
        secret_key: "test".into(),
        aws_profile: None,
        passphrase: "test".into(),
        object_key: "shop/old.db.enc".into(),
    };
    let stall = async {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let (mut stream, _) = server.accept().await.unwrap();
        stream.read_exact(&mut [0; 4]).await.unwrap();
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\nshort")
            .await
            .unwrap();
        stream
    };
    let (result, _open_socket) = tokio::time::timeout(Duration::from_secs(5), async {
        tokio::join!(download_backup(request, Duration::from_millis(500)), stall)
    })
    .await
    .unwrap();
    assert!(matches!(result, Err(s) if s.contains("timed out")));
}

#[tokio::test]
async fn authenticated_but_truncated_sqlite_never_replaces_the_shop() {
    let dir = crate::backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let live = dir.0.join(crate::DB_FILENAME);
    rusqlite::Connection::open(&live)
        .unwrap()
        .execute_batch("CREATE TABLE orders(id); INSERT INTO orders VALUES(37)")
        .unwrap();
    let before = std::fs::read(&live).unwrap();
    let body = encrypt_data(&before[..100], "test").unwrap();
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}", server.local_addr().unwrap());
    let store = std::thread::spawn(move || {
        let (mut stream, _) = server.accept().unwrap();
        let mut lines = BufReader::new(&stream).lines();
        assert!(lines.next().unwrap().unwrap().starts_with("GET "));
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .unwrap();
        stream.write_all(&body).unwrap();
    });
    let request = DownloadRequest {
        endpoint,
        region: "us-east-1".into(),
        bucket: "test-bucket".into(),
        access_key: "test".into(),
        secret_key: "test".into(),
        aws_profile: None,
        passphrase: "test".into(),
        object_key: "shop/old.db.enc".into(),
    };
    let download = download_backup(request, Duration::from_secs(10))
        .await
        .unwrap();
    store.join().unwrap();
    let result = apply_download(&download, &dir.0, &dir.0);
    assert!(matches!(result, Err(s) if s.contains("damaged")));
    assert_eq!(std::fs::read(live).unwrap(), before);
}

fn existing_shop(dir: &Path) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open(dir.join(DB_FILENAME)).unwrap();
    conn.execute_batch(
        "PRAGMA journal_mode=WAL; CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
         PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO settings VALUES('marker','committed');",
    )
    .unwrap();
    assert!(dir.join(DB_FILES[1]).metadata().unwrap().len() > 0);
    conn
}

fn assert_marker(conn: &rusqlite::Connection) {
    let value: String = conn
        .query_row("SELECT value FROM settings WHERE key='marker'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(value, "committed");
}

#[test]
fn recovery_round_trip_is_non_clobbering_and_can_be_backed_up_again() {
    use std::fs;
    let temp = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let src = temp.0.join("source");
    let data = temp.0.join("target");
    for dir in [&src, &data] {
        fs::create_dir_all(dir.join("designs/2")).unwrap();
    }
    let path = src.join(DB_FILENAME);
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch(include_str!("../../test-data/upgrade/sqlite-v1.1.3.sql"))
        .unwrap();
    conn.execute_batch(
        "UPDATE design_approvals SET proof_file_path='designs/2/cup.pes';
         UPDATE settings SET value='private-synthetic' WHERE key='smtp_password';
         UPDATE design_files SET file_path='/outside/eagle.dst' WHERE id=1;",
    )
    .unwrap();
    fs::write(src.join("designs/2/cup.pes"), b"approved-stitches").unwrap();
    fs::write(src.join("designs/2/unused.pes"), b"private-synthetic").unwrap();
    fs::write(data.join("designs/2/cup.pes"), b"old shop").unwrap();
    let copy = src.join("copy.db");
    backup_security::snapshot_sqlite(&path, &copy).unwrap();
    let (bytes, coverage) = recovery::pack(&copy, &src).unwrap();
    assert_eq!(coverage.included, 1);
    assert_eq!(coverage.external, ["/outside/eagle.dst"]);
    assert!(coverage
        .missing
        .contains(&"images/designs/1/eagle.png".into()));
    assert!(!bytes
        .windows(b"private-synthetic".len())
        .any(|w| w == b"private-synthetic"));
    drop(conn);
    fs::remove_dir_all(src).unwrap();
    let live = existing_shop(&data);
    apply_download(&Download(bytes), &data, &data).unwrap();
    let stored: String = live
        .query_row("SELECT file_path FROM design_files WHERE id=2", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(fs::read(data.join(&stored)).unwrap(), b"approved-stitches");
    assert_eq!(
        fs::read(data.join("designs/2/cup.pes")).unwrap(),
        b"old shop"
    );
    let proof: String = live
        .query_row("SELECT proof_file_path FROM design_approvals", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(proof, stored);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(data.join(stored))
                .unwrap()
                .permissions()
                .mode()
                & 0o077,
            0
        );
    }
    let again = data.join("again.db");
    backup_security::snapshot_sqlite(&data.join(DB_FILENAME), &again).unwrap();
    let (_, coverage) = recovery::pack(&again, &data).unwrap();
    assert_eq!(coverage.included, 1);
}

#[test]
fn settings_alone_is_not_a_shop() {
    let dir = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let live = existing_shop(&dir.0);
    let partial = Download(std::fs::read(dir.0.join(DB_FILENAME)).unwrap());
    let result = apply_download(&partial, &dir.0, &dir.0);
    assert!(matches!(result, Err(s) if s.contains("Incomplete")));
    assert_marker(&live);
}

#[test]
fn disk_full_mid_copy_rolls_back_and_releases_the_writer() {
    let dir = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let mut live = existing_shop(&dir.0);
    let incoming = rusqlite::Connection::open_in_memory().unwrap();
    incoming
        .execute_batch(include_str!("../../test-data/upgrade/sqlite-v1.1.2.sql"))
        .unwrap();
    live.execute_batch("PRAGMA max_page_count=5").unwrap();
    let error = replace_database(&incoming, &mut live, &dir.0).unwrap_err();
    assert!(error.contains("full"), "{error}");
    assert_marker(&live);
    live.execute_batch("INSERT INTO settings VALUES('usable','yes')")
        .unwrap();
    drop(live);
    assert_marker(&rusqlite::Connection::open(dir.0.join(DB_FILENAME)).unwrap());
}

#[test]
fn missing_referenced_stitch_record_cannot_replace_the_shop() {
    let dir = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let live = existing_shop(&dir.0);
    let path = dir.0.join("incomplete.db");
    let incoming = rusqlite::Connection::open(&path).unwrap();
    incoming
        .execute_batch(include_str!("../../test-data/upgrade/sqlite-v1.1.2.sql"))
        .unwrap();
    incoming
        .execute_batch("PRAGMA foreign_keys=OFF; DELETE FROM design_files;")
        .unwrap();
    drop(incoming);
    let result = apply_download(&Download(std::fs::read(path).unwrap()), &dir.0, &dir.0);
    assert!(matches!(result, Err(s) if s.contains("references")));
    assert_marker(&live);
}

#[test]
fn preview_supports_pre_trash_tables_but_never_counts_a_view_as_shop_data() {
    let dir = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let db = dir.0.join("old.db");
    let conn = rusqlite::Connection::open(&db).unwrap();
    conn.execute_batch(
        "CREATE TABLE customers(id); INSERT INTO customers VALUES (1);
         CREATE TABLE orders(id); CREATE TABLE designs(id);",
    )
    .unwrap();
    assert_eq!(snapshot_counts(&db).unwrap().customers, 1);
    conn.execute_batch("DROP TABLE customers; CREATE VIEW customers AS SELECT 1 AS id;")
        .unwrap();
    assert!(snapshot_counts(&db).is_err());
}

#[test]
fn previews_the_selected_snapshot_not_the_live_shop_even_when_sizes_match() {
    let dir = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let db = dir.0.join(DB_FILENAME);
    let live = rusqlite::Connection::open(&db).unwrap();
    live.execute_batch(include_str!("../../test-data/upgrade/sqlite-v1.1.3.sql"))
        .unwrap();
    live.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE);")
        .unwrap();
    let snapshot = |name: &str| {
        let path = dir.0.join(name);
        backup_security::snapshot_sqlite(&db, &path).unwrap();
        Download(std::fs::read(path).unwrap())
    };
    let older = snapshot("old.db");
    live.execute_batch("INSERT INTO customers (name) VALUES ('Manual test customer');")
        .unwrap();
    let newer = snapshot("new.db");
    assert_eq!(older.0.len(), newer.0.len());
    live.execute_batch("UPDATE customers SET deleted_at = datetime('now');")
        .unwrap();
    let before = std::fs::read_dir(&dir.0).unwrap().count();
    for (download, expected) in [(older, 2), (newer, 3)] {
        let (records, recovery) = download.preview(&dir.0).unwrap();
        assert!(recovery.is_none());
        assert_eq!(
            (records.customers, records.orders, records.designs),
            (expected, 3, 2)
        );
    }
    assert_eq!(std::fs::read_dir(&dir.0).unwrap().count(), before);
    assert_eq!(snapshot_counts(&db).unwrap().customers, 0);
}

#[test]
fn restores_legacy_shop_and_preserves_previous_wal_and_local_key() {
    let dir = backup_security::SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let live = existing_shop(&dir.0);
    let data = dir.0.join("data");
    std::fs::create_dir_all(data.join("vault")).unwrap();
    let key = data.join(backup_security::VAULT_KEY_PATH);
    std::fs::write(&key, [57; 32]).unwrap();
    let path = dir.0.join("legacy.db");
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(include_str!("../../test-data/upgrade/sqlite-v1.1.3.sql"))
        .unwrap();
    let download = Download(std::fs::read(path).unwrap());
    let mut previous = Vec::new();
    for _ in 0..2 {
        let RestoreResponse::Applied {
            report,
            previous_database,
            ..
        } = apply_download(&download, &dir.0, &data).unwrap()
        else {
            panic!()
        };
        assert!(report
            .credentials_needing_reentry
            .contains(&"smtp_password".to_string()));
        assert_eq!(std::fs::read(&key).unwrap(), [57; 32]);
        let count: u32 = live
            .query_row("SELECT count(*) FROM orders", [], |r| r.get(0))
            .unwrap();
        assert!(count > 0);
        previous.push(previous_database);
    }
    assert_ne!(previous[0], previous[1]);
    assert_marker(&rusqlite::Connection::open(&previous[0]).unwrap());
}
