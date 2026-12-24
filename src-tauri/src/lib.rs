mod projects;

use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct SidecarState(Mutex<Option<Child>>);

fn spawn_sidecar() -> Result<Child, String> {
    #[cfg(debug_assertions)]
    {
        // Dev mode: run TypeScript sidecar directly via local tsx CLI (no shell wrapper so kill() is exact).
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let project_root = manifest_dir
            .parent()
            .ok_or_else(|| "无法定位项目根目录".to_string())?;
        let tsx_cli = project_root
            .join("node_modules")
            .join("tsx")
            .join("dist")
            .join("cli.mjs");
        let entry = project_root.join("server").join("index.ts");

        let mut cmd = Command::new("node");
        cmd.arg(tsx_cli)
            .arg("watch")
            .arg(entry)
            .current_dir(project_root)
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit());

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        cmd.spawn()
            .map_err(|e| format!("启动 TS Sidecar (dev) 失败: {e}"))
    }

    #[cfg(not(debug_assertions))]
    {
        // Release mode: run bundled standalone sidecar binary next to create-flow.exe.
        let exe = std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {e}"))?;
        let dir = exe
            .parent()
            .ok_or_else(|| "无法获取当前程序目录".to_string())?;
        #[cfg(target_os = "windows")]
        let bin_name = "createflow-engine.exe";
        #[cfg(not(target_os = "windows"))]
        let bin_name = "createflow-engine";

        let sidecar_path = dir.join(bin_name);
        let mut cmd = Command::new(&sidecar_path);
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        cmd.spawn()
            .map_err(|e| format!("启动 Sidecar ({}) 失败: {e}", sidecar_path.display()))
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            projects::project_index,
            projects::project_load,
            projects::project_save,
            projects::storage_read,
            projects::storage_write,
            projects::media_index
        ])
        .manage(SidecarState(Mutex::new(None)))
        .setup(|app| {
            match spawn_sidecar() {
                Ok(child) => {
                    let state = app.state::<SidecarState>();
                    if let Ok(mut guard) = state.0.lock() {
                        *guard = Some(child);
                    };
                }
                Err(err) => {
                    eprintln!("[CreateFlow] {err}");
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building CreateFlow desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<SidecarState>();
            if let Ok(mut guard) = state.0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            };
        }
    });
}
