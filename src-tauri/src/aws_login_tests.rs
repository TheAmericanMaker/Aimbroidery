//! Only synthetic sessions. Use a subprocess so no other test can observe an
//! AWS environment override and the SDK cannot read the developer's profile.
use super::*;
use crate::backup_security::SnapshotDir;
use crate::cloud_backup::{build_s3_client, S3Client};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    process::Command,
};

#[test]
fn rejects_unsafe_destinations_and_implicit_profiles() {
    for profile in [
        "", "default", "DEFAULT", "--region", "../admin", "x\ny", "a b",
    ] {
        assert!(validate(profile, "us-east-1", "shop-example").is_err());
    }
    for bucket in [
        "",
        "a/b",
        "127.0.0.1",
        "shop..example",
        "name-s3alias",
        "name.mrap",
        "name--x-s3",
        "arn:aws:s3:::shop",
    ] {
        assert!(validate("shop", "us-east-1", bucket).is_err());
    }
    assert!(validate("shop", "region.invalid/path", "shop-example").is_err());
    assert!(validate("shop-1.qa", "us-east-1", "shop-example").is_ok());
}

#[tokio::test]
async fn named_session_only_and_no_reuse_after_logout() {
    if let Some(root) = std::env::var_os("SHOP_TEST_AWS_HOME") {
        return isolated_sdk_worker(root).await;
    }
    let tmp = SnapshotDir::create(&std::env::temp_dir()).unwrap();
    let mut process = Command::new(std::env::current_exe().unwrap());
    process.env_clear();
    for key in [
        "SystemRoot",
        "SystemDrive",
        "WINDIR",
        "PATH",
        "LD_LIBRARY_PATH",
        "DYLD_LIBRARY_PATH",
    ] {
        if let Some(v) = std::env::var_os(key) {
            process.env(key, v);
        }
    }
    let result = process
        .args([
            "--exact",
            "cloud_backup::aws_login::tests::named_session_only_and_no_reuse_after_logout",
            "--nocapture",
        ])
        .current_dir(&tmp.0)
        .env("HOME", &tmp.0)
        .env("USERPROFILE", &tmp.0)
        .env("AWS_CONFIG_FILE", tmp.0.join("config"))
        .env("AWS_SHARED_CREDENTIALS_FILE", tmp.0.join("credentials"))
        .env("AWS_LOGIN_CACHE_DIRECTORY", &tmp.0)
        .env("AWS_ACCESS_KEY_ID", "ignored")
        .env("AWS_SECRET_ACCESS_KEY", "ignored")
        .env("AWS_EC2_METADATA_DISABLED", "true")
        .env("SHOP_TEST_AWS_HOME", &tmp.0)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "isolated login test failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(tmp.0.join("verified").exists(), "child test did not run");
}

async fn isolated_sdk_worker(root: std::ffi::OsString) {
    let root = std::path::PathBuf::from(root);
    assert_eq!(
        root.canonicalize().unwrap(),
        std::env::current_dir().unwrap().canonicalize().unwrap()
    );
    assert!(root
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with(".backup-snapshot-"));
    assert_eq!(
        std::env::var_os("AWS_LOGIN_CACHE_DIRECTORY").as_deref(),
        Some(root.as_os_str())
    );
    let arn = "arn:aws:iam::123456789012:user/fixture";
    let profile = format!("[profile shop]\nregion = us-east-1\nlogin_session = {arn}\n");
    let path = root.join("config");
    let token = root.join(format!("{:x}.json", Sha256::digest(arn)));
    fs::write(
        root.join("credentials"),
        "[shop]\naws_access_key_id=ignored\naws_secret_access_key=ignored\n",
    )
    .unwrap();
    let login = || build_s3_client("", "us-east-1", "shop-example", "", "", Some("shop"));
    fs::write(&path, profile.replace("profile shop", "default")).unwrap();
    assert!(login().await.is_err());
    fs::write(
        &path,
        format!("{profile}credential_process = must-not-run\n"),
    )
    .unwrap();
    assert!(matches!(login().await, Err(e) if e == INVALID));
    fs::write(&path, profile.replace("user/fixture", "root")).unwrap();
    assert!(matches!(login().await, Err(e) if e == SIGN_IN));
    fs::write(&path, &profile).unwrap();
    let fixture = |account: &str, session: &str| {
        serde_json::json!({
            "accessToken": {
                "accountId": account, "accessKeyId": "example-id", "secretAccessKey": "fixture-only",
                "sessionToken": session, "expiresAt": "2099-01-01T00:00:00Z"
            },
            "refreshToken": "unused", "clientId": "fixture", "dpopKey": "unused", "tokenType": "aws_sigv4"
        }).to_string()
    };
    for incorrect in [
        "not-json".to_owned(),
        fixture("000000000000", "wrong-account"),
        fixture("123456789012", ""),
        // An expired session with no usable refresh material cannot sign requests.
        fixture("123456789012", "expired").replace("2099-", "2001-"),
    ] {
        fs::write(&token, incorrect).unwrap();
        assert!(matches!(login().await, Err(e) if e == SIGN_IN));
    }
    for session in ["first-session", "second-session"] {
        fs::write(&token, fixture("123456789012", session)).unwrap();
        let (client, owner) = login().await.unwrap();
        assert_eq!(owner.as_deref(), Some("123456789012"));
        // Override the transport only in the test, after the real SDK has
        // resolved the explicit session. Never sign a request to a real host.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut token = false;
            let mut owner = false;
            let mut signed = false;
            for line in BufReader::new(&stream).lines() {
                let line = line.unwrap().to_ascii_lowercase();
                if line.is_empty() {
                    break;
                }
                token |= line == format!("x-amz-security-token: {session}");
                owner |= line == "x-amz-expected-bucket-owner: 123456789012";
                signed |= line.starts_with("authorization:")
                    && line.contains("aws4-hmac-sha256 ")
                    && line.contains("credential=example-id/")
                    && line.contains("x-amz-security-token");
            }
            let xml = "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>";
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{xml}",
                xml.len()
            )
            .unwrap();
            assert!(
                token && owner && signed,
                "token={token} owner={owner} signed={signed}"
            );
        });
        let local =
            S3Client::from_conf(client.config().to_builder().endpoint_url(endpoint).build());
        tokio::time::timeout(
            Duration::from_secs(10),
            local
                .list_objects_v2()
                .bucket("shop-example")
                .set_expected_bucket_owner(owner)
                .send(),
        )
        .await
        .unwrap()
        .unwrap();
        server.join().unwrap();
    }
    fs::remove_file(token).unwrap();
    assert!(matches!(login().await, Err(e) if e == SIGN_IN));
    fs::write(root.join("verified"), b"ok").unwrap();
}
