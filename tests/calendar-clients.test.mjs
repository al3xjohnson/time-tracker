import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarDefines } from '../scripts/calendar-clients.mjs';

test('The build embeds only public desktop IDs, including both Google targets when packaging on a Mac', () => {
  const local = {
    CLOCKSTITCH_OUTLOOK_CLIENT_ID: '12345678-1234-4234-8234-123456789abc',
    CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID: '123-mac.apps.googleusercontent.com',
    CLOCKSTITCH_GOOGLE_CLIENT_SECRET: 'must-never-ship',
  };
  const env = {
    CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID: '123-windows.apps.googleusercontent.com',
    CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID: '123-other.apps.googleusercontent.com',
    CLOCKSTITCH_UPDATE_PRIVATE_KEY: 'must-never-ship',
  };
  const replacements = calendarDefines(env, local);
  assert.deepEqual(replacements, {
    'process.env.CLOCKSTITCH_OUTLOOK_CLIENT_ID': JSON.stringify(local.CLOCKSTITCH_OUTLOOK_CLIENT_ID),
    'process.env.CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID': JSON.stringify(env.CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID),
    'process.env.CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID': JSON.stringify(
      env.CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID,
    ),
  });
  assert.ok(Object.values(calendarDefines({})).every((value) => JSON.parse(value) === ''));
});

test('Reject malformed IDs without printing credentials in the build log', () => {
  for (const name of [
    'CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID',
    'CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID',
    'CLOCKSTITCH_OUTLOOK_CLIENT_ID',
  ]) {
    assert.throws(
      () => calendarDefines({ [name]: 'accidental-secret' }),
      (error) => {
        assert.ok(error.message.includes(name));
        assert.doesNotMatch(error.message, /accidental-secret/);
        return true;
      },
    );
  }
});
