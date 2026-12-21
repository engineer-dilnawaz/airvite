declare const TEST_BUILD: boolean | undefined;

/**
 * AirVite Test: the beta build (AIRVITE_TEST=1 at build time, see scripts/build.mjs and electron-builder.config.cjs).
 * It installs beside AirVite under its own name, settings, history folder and port, talks to every AirVite on the
 * Wi-Fi like any other copy, and only ever updates to the newest beta pre-release.
 */
export const TEST = typeof TEST_BUILD !== "undefined" && TEST_BUILD;
