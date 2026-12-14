// Background re-patcher started at logon by `solstice install`. GUI subsystem so no console window appears.
#![windows_subsystem = "windows"]

fn main() {
    // `solstice install --spa <path>` puts `--spa <path>` in the Run value.
    let args: Vec<String> = std::env::args().collect();
    let spa = match args.iter().position(|a| a == "--spa").and_then(|i| args.get(i + 1)) {
        Some(p) => Ok(p.into()),
        None => solstice::default_spa(),
    };
    if let (Ok(spa), Ok(ext)) = (spa, solstice::ext_dir()) {
        let _ = solstice::watch(&spa, &ext);
    }
}
