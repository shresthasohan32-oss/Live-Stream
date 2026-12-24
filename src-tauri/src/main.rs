// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Serialize, Deserialize, Debug)]
pub struct AdbDeviceInfo {
    pub serial: String,
    pub state: String,
    pub model: String,
    pub connection_type: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct SystemSpecs {
    pub os: String,
    pub arch: String,
    pub adb_available: bool,
}

#[tauri::command]
fn get_system_specs() -> SystemSpecs {
    let adb_check = Command::new("adb").arg("version").output().is_ok();
    SystemSpecs {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        adb_available: adb_check,
    }
}

#[tauri::command]
fn scan_adb_devices() -> Result<Vec<AdbDeviceInfo>, String> {
    let output = Command::new("adb")
        .arg("devices")
        .arg("-l")
        .output()
        .map_err(|e| format!("Failed to execute adb: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut devices = Vec::new();

    for line in stdout.lines().skip(1) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 2 {
            continue;
        }

        let serial = parts[0].to_string();
        let state = parts[1].to_string();
        let mut model = "Android Device".to_string();

        for part in &parts {
            if part.starts_with("model:") {
                model = part[6..].replace('_', " ");
            }
        }

        let connection_type = if serial.contains(':') {
            "wireless".to_string()
        } else {
            "usb".to_string()
        };

        devices.push(AdbDeviceInfo {
            serial,
            state,
            model,
            connection_type,
        });
    }

    Ok(devices)
}

#[tauri::command]
fn pair_wireless_adb(host: String, port: u16, code: String) -> Result<String, String> {
    let output = Command::new("adb")
        .arg("pair")
        .arg(format!("{}:{}", host, port))
        .arg(code)
        .output()
        .map_err(|e| format!("Failed to run adb pair: {}", e))?;

    let out = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let err = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if output.status.success() {
        Ok(out)
    } else {
        Err(if err.is_empty() { out } else { err })
    }
}

#[tauri::command]
fn connect_wireless_adb(host: String, port: u16) -> Result<String, String> {
    let output = Command::new("adb")
        .arg("connect")
        .arg(format!("{}:{}", host, port))
        .output()
        .map_err(|e| format!("Failed to run adb connect: {}", e))?;

    let out = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if output.status.success() && !out.contains("failed") && !out.contains("cannot connect") {
        Ok(out)
    } else {
        Err(out)
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_system_specs,
            scan_adb_devices,
            pair_wireless_adb,
            connect_wireless_adb
        ])
        .run(tauri::generate_context!())
        .expect("error while running Exclusive Mirror Tauri application");
}
