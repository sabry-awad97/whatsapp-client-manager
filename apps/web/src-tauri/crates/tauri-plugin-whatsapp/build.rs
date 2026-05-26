fn main() {
    tauri_plugin::Builder::new(&[
        "wa_list_accounts",
        "wa_add_account",
        "wa_remove_account",
        "wa_status",
        "wa_request_pair_code",
        "wa_send_text_message",
        "wa_mark_read",
        "wa_set_presence",
        "wa_disconnect",
        "wa_get_db_path",
        "wa_get_registry_path",
    ])
    .build();
}
