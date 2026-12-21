// The installers' settings, from package.json's "build". AIRVITE_TEST=1 makes AirVite Test, the beta: its own app id,
// name, icon and installer names, so it installs beside AirVite instead of over it. Without it nothing changes.
const base = require("./package.json").build;

module.exports =
  process.env.AIRVITE_TEST === "1"
    ? {
        ...base,
        appId: "app.landrop.desktop.test",
        productName: "AirVite Test",
        artifactName: "AirVite-Test-mac-${arch}.${ext}",
        mac: { ...base.mac, icon: "assets/icon-test.png" },
        win: { ...base.win, icon: "assets/icon-test.png", artifactName: "AirVite-Test-win-${arch}.${ext}" },
      }
    : base;
