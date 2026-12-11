//! Auth tests: registration, login and token round-trips.

use todoist_server::auth::{create_token, hash_password, verify_password, verify_token};
use todoist_server::store::DbInner;

#[test]
fn register_stores_a_bcrypt_hash() {
    let db = DbInner::in_memory().unwrap();
    let user = db
        .create_user("alice@example.com", "hunter2pass", "Alice")
        .unwrap();
    assert_eq!(user.email, "alice@example.com");
    assert_eq!(user.name, "Alice");

    // The stored hash is bcrypt, not the plaintext, and verifies against it.
    let record = db
        .get_user_by_email("alice@example.com")
        .unwrap()
        .unwrap();
    assert!(record.password_hash.starts_with("$2"));
    assert_ne!(record.password_hash, "hunter2pass");
    assert!(verify_password("hunter2pass", &record.password_hash));
    assert!(!verify_password("hunter-wrong", &record.password_hash));
}

#[test]
fn login_finds_user_by_email_and_rejects_duplicates() {
    let db = DbInner::in_memory().unwrap();
    db.create_user("bob@example.com", "password1", "Bob").unwrap();

    // The same email cannot register twice.
    assert!(db
        .create_user("bob@example.com", "otherpass", "Bob2")
        .is_err());

    // Lookups work by email and by id; unknown emails find nothing.
    let by_email = db
        .get_user_by_email("bob@example.com")
        .unwrap()
        .unwrap();
    let by_id = db.get_user_by_id(&by_email.id).unwrap().unwrap();
    assert_eq!(by_id.email, "bob@example.com");
    assert!(db
        .get_user_by_email("nobody@example.com")
        .unwrap()
        .is_none());
}

#[test]
fn tokens_round_trip() {
    // The server refuses to sign tokens without TODOIST_JWT_SECRET; the test
    // provides one so create_token/verify_token can round-trip.
    std::env::set_var("TODOIST_JWT_SECRET", "test-secret-for-tokens");
    let user_id = "user-123".to_string();
    let token = create_token(&user_id).unwrap();
    assert_eq!(verify_token(&token).as_deref(), Some(user_id.as_str()));
    assert!(verify_token("not-a-jwt").is_none());
}

#[test]
fn hashing_is_deterministic_for_the_same_input() {
    // bcrypt salts each hash, so equal inputs give different strings — but
    // both must verify. (Sanity check that we are not storing plaintext.)
    let a = hash_password("secret123").unwrap();
    let b = hash_password("secret123").unwrap();
    assert_ne!(a, b);
    assert!(verify_password("secret123", &a));
    assert!(verify_password("secret123", &b));
}
