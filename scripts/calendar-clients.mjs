// Only public desktop IDs belong in the distributed main process. The build
// host can be a Mac even when the installer will run on Windows.
const google = /^\d+(?:-[a-z0-9_-]+)?\.apps\.googleusercontent\.com$/i;
const outlook = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function calendarDefines(env, local = {}) {
  const define = {};
  for (const [name, format] of [
    ['CLOCKSTITCH_OUTLOOK_CLIENT_ID', outlook],
    ['CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID', google],
    ['CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID', google],
  ]) {
    const id = (env[name] ?? local[name] ?? '').trim();
    if (id && (id.length > 256 || !format.test(id)))
      throw Error(
        'Invalid desktop application client ID in ' + name + '. Check your calendar configuration.',
      );
    define['process.env.' + name] = JSON.stringify(id);
  }
  return define;
}
