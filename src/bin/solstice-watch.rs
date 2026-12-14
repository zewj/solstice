// Background re-patcher started at logon by `solstice install`. GUI subsystem so no console window appears.
#![windows_subsystem = "windows"]

fn main() {
    if let (Ok(spa), Ok(ext)) = (solstice::default_spa(), solstice::ext_dir()) {
        let _ = solstice::watch(&spa, &ext);
    }
}
