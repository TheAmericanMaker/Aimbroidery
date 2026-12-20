//! Use only the explicitly selected `aws login` session. Never run a profile's
//! credential_process, resolve the default credential chain, or return keys over IPC.
use super::{Credentials, Duration, Region};
use aws_config::{login::LoginCredentialsProvider, provider_config::ProviderConfig};
use aws_credential_types::provider::ProvideCredentials;
use aws_runtime::env_config::file::EnvConfigFiles;
use aws_types::os_shim_internal::{Env, Fs};
use std::time::SystemTime;

const INVALID: &str = "AWS login requires a named profile, an AWS region and a general purpose bucket in the same account. Do not supply keys or a custom endpoint.";
const SIGN_IN: &str = "AWS login is missing, expired or unavailable. Sign in again with aws login for the selected profile and retry.";

fn region_ok(region: &str) -> bool {
    (5..=63).contains(&region.len())
        && region.starts_with(|c: char| c.is_ascii_lowercase())
        && region.ends_with(|c: char| c.is_ascii_digit())
        && region
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn validate(name: &str, region: &str, bucket: &str) -> Result<(), &'static str> {
    let alnum = |c: char| c.is_ascii_alphanumeric();
    if !name.starts_with(alnum)
        || name.len() > 128
        || name.eq_ignore_ascii_case("default")
        || !name.chars().all(|c| alnum(c) || "_.-".contains(c))
        || !region_ok(region)
        || !(3..=63).contains(&bucket.len())
        || !bucket.starts_with(alnum)
        || !bucket.ends_with(alnum)
        || !bucket
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-.".contains(&b))
        || bucket.contains("..")
        || bucket.parse::<std::net::Ipv4Addr>().is_ok()
        || ["-s3alias", "--ol-s3", ".mrap", "--x-s3", "--table-s3"]
            .iter()
            .any(|suffix| bucket.ends_with(suffix))
    {
        return Err(INVALID);
    }
    Ok(())
}

async fn resolve(name: &str, region: &str) -> Result<(Credentials, String), &'static str> {
    // Parse just the config, not the shared static credentials file. Do not
    // forward service URLs, other profiles or profile providers into either SDK.
    let files = EnvConfigFiles::builder()
        .include_default_config_file(true)
        .build();
    let profiles = aws_config::profile::load(&Fs::real(), &Env::real(), &files, None)
        .await
        .map_err(|_| SIGN_IN)?;
    let profile = profiles.get_profile(name).ok_or(SIGN_IN)?;
    if [
        "credential_process",
        "aws_access_key_id",
        "aws_secret_access_key",
        "aws_session_token",
        "source_profile",
        "role_arn",
        "credential_source",
        "web_identity_token_file",
        "sso_session",
        "sso_start_url",
        "endpoint_url",
        "services",
    ]
    .iter()
    .any(|key| profile.get(key).is_some())
    {
        return Err(INVALID);
    }
    let arn = profile.get("login_session").ok_or(SIGN_IN)?;
    let (account, principal) = arn
        .strip_prefix("arn:aws:iam::")
        .or_else(|| arn.strip_prefix("arn:aws:sts::"))
        .and_then(|s| s.split_once(':'))
        .ok_or(SIGN_IN)?;
    if account.len() != 12
        || !account.bytes().all(|b| b.is_ascii_digit())
        || !["user/", "assumed-role/", "federated-user/"]
            .iter()
            .any(|p| principal.starts_with(p) && principal.len() > p.len())
    {
        return Err(SIGN_IN);
    }
    let login_region = profile.get("region").unwrap_or(region);
    if !region_ok(login_region) {
        return Err(INVALID);
    }
    let config = ProviderConfig::default().with_region(Some(Region::new(login_region.to_owned())));
    let credentials = LoginCredentialsProvider::builder(arn)
        .configure(&config)
        .build()
        .provide_credentials()
        .await
        .map_err(|_| SIGN_IN)?;
    if credentials.account_id().map(|id| id.as_str()) != Some(account)
        || credentials
            .session_token()
            .is_none_or(|s| s.trim().is_empty())
        || credentials.access_key_id().trim().is_empty()
        || credentials.secret_access_key().trim().is_empty()
        || credentials
            .expiry()
            .is_none_or(|expiry| expiry <= SystemTime::now())
    {
        return Err(SIGN_IN);
    }
    Ok((credentials, account.to_owned()))
}

pub(super) async fn credentials(
    name: &str,
    region: &str,
    bucket: &str,
) -> Result<(Credentials, String), &'static str> {
    validate(name, region, bucket)?;
    // AWS Sign-In may refresh its cache. Refuse endpoint overrides even on
    // refresh, where forwarding a refresh token would expose the session.
    if [
        "AWS_ENDPOINT_URL",
        "AWS_ENDPOINT_URL_SIGNIN",
        "AWS_ENDPOINT_URL_S3",
    ]
    .iter()
    .any(|key| std::env::var_os(key).is_some())
    {
        return Err("AWS login cannot be used with AWS endpoint overrides. Remove them and restart the app.");
    }
    tokio::time::timeout(Duration::from_secs(30), resolve(name, region))
        .await
        .map_err(|_| SIGN_IN)?
}

#[cfg(test)]
#[path = "aws_login_tests.rs"]
mod tests;
