// electron-builder afterPack hook: ad-hoc sign the app.
//
// Without an Apple Developer ID the app is not signed, but packaging changes Electron's
// Info.plist, which breaks its built-in signature, and Apple Silicon Macs refuse to run code
// with a broken signature. An ad-hoc signature ("-") makes the bundle consistent again. It
// does not satisfy Gatekeeper for downloads; see the README for opening an unsigned app.
const { execFileSync } = require("node:child_process");
const path = require("node:path");

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  console.log(`  • ad-hoc signed  ${app}`);
};
