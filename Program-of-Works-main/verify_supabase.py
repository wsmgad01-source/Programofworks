import http.client
import secrets

import server


TABLE_COLUMNS = {
    "users": (
        "username, department, email, role, salt, password_hash, created_at"
    ),
    "sessions": "token_hash, username, expires_at",
    "submissions": (
        "id, owner_username, department, type, name, event_date, status, "
        "admin_comment, current_stage, last_remarks, created_at, updated_at"
    ),
    "approval_logs": (
        "id, submission_id, department, action, remarks, acted_by, created_at"
    ),
    "submission_attachments": (
        "id, submission_id, storage_name, original_name, mime_type, size, created_at"
    ),
    "password_reset_tokens": "token_hash, username, expires_at",
    "password_reset_throttle": "username, requested_at",
}


def verify_database():
    if not server.DATABASE_URL:
        raise ValueError("Set EVENT_APP_DATABASE_URL before checking Supabase.")
    server.initialize_database()
    with server.database() as connection:
        for table, columns in TABLE_COLUMNS.items():
            connection.execute(f"SELECT {columns} FROM {table} LIMIT 0")


def verify_storage():
    storage_name = f"health-checks/{secrets.token_hex(24)}.txt"
    expected_content = b"Program of Works Supabase Storage check"
    uploaded = False
    try:
        connection, response = server.supabase_storage_request(
            "POST",
            storage_name,
            body=expected_content,
            content_type="text/plain",
            content_length=len(expected_content),
        )
        uploaded = True
        try:
            response.read()
        finally:
            connection.close()

        connection, response = server.supabase_storage_request("GET", storage_name)
        try:
            actual_content = response.read()
        finally:
            connection.close()
        if actual_content != expected_content:
            raise RuntimeError("Supabase Storage returned different file contents.")
    finally:
        if uploaded:
            server.remove_attachment_files([storage_name])


def main():
    errors = (OSError, RuntimeError, ValueError, http.client.HTTPException)
    errors += server.POSTGRES_ERRORS
    try:
        server.validate_supabase_configuration()
        verify_database()
        print("Supabase PostgreSQL schema and connection: OK")
        verify_storage()
        print("Supabase Storage upload, download, and delete: OK")
    except errors as error:
        raise SystemExit(f"Supabase verification failed: {error}") from error


if __name__ == "__main__":
    main()
