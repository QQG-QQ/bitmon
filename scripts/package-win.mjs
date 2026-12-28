import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { packager } from "@electron/packager";

const root = process.cwd();
const stageDir = path.join(root, ".pkg-stage");
const outDir = path.join(root, "release");

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const minimalPkg = {
  name: pkg.name,
  version: pkg.version,
  main: pkg.main,
};
fs.writeFileSync(path.join(stageDir, "package.json"), JSON.stringify(minimalPkg, null, 2));
fs.cpSync(path.join(root, "dist"), path.join(stageDir, "dist"), { recursive: true });
fs.cpSync(path.join(root, "dist-electron"), path.join(stageDir, "dist-electron"), { recursive: true });
fs.cpSync(path.join(root, "assets"), path.join(stageDir, "assets"), { recursive: true });

const appPaths = await packager({
  dir: stageDir,
  out: outDir,
  name: "BitMon",
  platform: "win32",
  arch: "x64",
  electronVersion: "33.3.1",
  overwrite: true,
  asar: false,
  download: {
    mirrorOptions: {
      mirror: "https://npmmirror.com/mirrors/electron/",
    },
  },
});

const builtDir = appPaths[0];
const zipPath = path.join(outDir, "BitMon-win32-x64.zip");

execFileSync("python3", [
  "-c",
  `
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
base = os.path.dirname(src)
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zf:
    for r, _, files in os.walk(src):
        for f in files:
            p = os.path.join(r, f)
            zf.write(p, os.path.relpath(p, base))
`,
  builtDir,
  zipPath,
]);

fs.rmSync(stageDir, { recursive: true, force: true });
console.log("PACKAGED:", builtDir);
console.log("ZIP:", zipPath);
