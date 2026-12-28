mod commands;
mod models;
mod rabbitmq;
mod streaming;
mod updates;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            updates::install_crypto_provider();
            commands::migrate_legacy_data(&app.handle());
            app.manage(commands::LoadTestControl::default());
            app.manage(streaming::StreamHub::default());
            app.manage(rabbitmq::MqHub::default());
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::send_request,
            commands::save_response_file,
            commands::list_history,
            commands::clear_history,
            commands::list_collections,
            commands::save_collections,
            commands::run_load_test,
            commands::cancel_load_test,
            commands::get_ai_config,
            commands::save_ai_config,
            commands::test_ai_config,
            commands::generate_ai_report,
            commands::app_version,
            streaming::start_sse,
            streaming::stop_stream,
            streaming::ws_connect,
            streaming::ws_send,
            streaming::ws_close,
            rabbitmq::mq_publish,
            rabbitmq::mq_get,
            rabbitmq::mq_start_consume,
            rabbitmq::mq_stop_consume,
            updates::check_update,
            updates::install_update,
            updates::get_update_settings,
            updates::save_update_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pulse API Studio");
}
