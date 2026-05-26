// Required by tauri-plugin to generate capability glue code.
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
    ])
    .build();
}
