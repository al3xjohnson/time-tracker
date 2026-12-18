import assert from 'node:assert/strict';
import { captureFailure, click, getState } from './desktop-fixture.mjs';

export function captureAuditFailure(app, error, view) {
  const suffix = view ? '-' + view.toLowerCase().replace(/[^a-z0-9]+/g, '-') : '';
  return captureFailure('desktop-audit' + suffix, app, error);
}

export async function checkProjectColors(page) {
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    const radios = page.getByRole('radio');
    assert.equal(await radios.count(), 12);
    for (const radio of await radios.all()) {
      const label = await radio.getAttribute('aria-label');
      assert.ok(
        await radio.evaluate((el) => {
          const style = getComputedStyle(el);
          return style.appearance !== 'none' && parseFloat(style.width) <= 20;
        }),
        label + ' needs a visible native radio',
      );
      assert.ok(await page.getByText(label, { exact: true }).isVisible(), label + ' needs a visible name');
    }
    await radios.first().press('ArrowRight');
    assert.ok(await radios.nth(1).isChecked());
    const selected = page.locator('.iconpicker [aria-pressed=true]');
    await selected.focus();
    assert.ok(
      await selected.evaluate((el) => parseFloat(getComputedStyle(el).borderWidth) > 0),
      'Keep the selected icon marked while focused',
    );
  } finally {
    await page.emulateMedia({ forcedColors: 'none' });
  }
}

export async function checkSwitches(page) {
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    const toggle = page.getByRole('switch', { name: 'Show seconds' });
    const ring = () =>
      toggle.evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.outline, style.outlineOffset];
      });
    const borderColors = [];
    for (const checked of [false, true]) {
      assert.equal(await toggle.isChecked(), checked);
      assert.ok(
        await toggle.evaluate((el) => {
          const style = getComputedStyle(el);
          return (
            parseFloat(style.borderWidth) > 0 &&
            style.borderStyle === 'solid' &&
            style.borderColor !== style.backgroundColor
          );
        }),
        'Both switch states need a visible track',
      );
      await toggle.focus();
      await page.keyboard.press('Tab');
      const unfocused = await ring();
      await page.keyboard.press('Shift+Tab');
      assert.ok(await toggle.evaluate((el) => el.matches(':focus-visible')));
      assert.notDeepEqual(await ring(), unfocused, 'Keyboard focus must differ from switch state');
      borderColors.push(await toggle.evaluate((el) => getComputedStyle(el).borderColor));
      await toggle.press('Space');
      await page.getByRole('switch', { name: 'Show seconds', checked: !checked }).waitFor();
    }
    assert.notEqual(
      borderColors[0],
      borderColors[1],
      'Checked switch border must stay distinct while focused',
    );
  } finally {
    await page.emulateMedia({ forcedColors: 'none' });
  }
}

export async function checkDateField(page, name) {
  const input = page.getByLabel(name);
  await input.focus();
  // Date inputs can clip their native year segment without reporting scroll overflow.
  // Compare the focused field to the browser's intrinsic width in the same font and locale.
  const fits = await input.evaluate((el) => {
    const probe = el.cloneNode();
    probe.removeAttribute('aria-label');
    Object.assign(probe.style, {
      position: 'absolute',
      visibility: 'hidden',
      width: 'max-content',
      maxWidth: 'none',
    });
    el.after(probe);
    const needed = probe.getBoundingClientRect().width;
    probe.remove();
    const box = el.getBoundingClientRect(),
      label = el.parentElement.getBoundingClientRect();
    return (
      box.width + 1 >= needed &&
      box.left >= label.left - 1 &&
      box.right <= label.right + 1 &&
      getComputedStyle(el).opacity === '1'
    );
  });
  assert.ok(fits, name + ' must fit the native date parts and calendar icon');
}

export async function checkUndo(page, audit) {
  // A full list used to put Undo 34 forward Tab presses away from the heading.
  const entries = await page.evaluate(async () => {
    const api = window.clockstitch;
    const { projects } = await api.get();
    const day = new Date();
    day.setDate(day.getDate() - 1);
    day.setHours(9, 0, 0, 0);
    for (let i = 0; i < 12; i++) {
      const start = day.getTime() + i * 1200000;
      const { error } = await api.dispatch((await api.get()).revision, {
        kind: 'save',
        projectId: projects[0].id,
        start,
        end: start + 600000,
        note: 'Keyboard sample ' + i,
      });
      if (error) throw Error(error);
    }
    return (await api.get()).entries;
  });
  await click(page, 'Timers');
  await click(page, 'Time entries');
  await page.getByTitle('Previous day').click();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const announcement = page.getByRole('status').filter({ hasText: 'Undo' });
  async function remove(note) {
    await page.getByText(note, { exact: true }).click();
    await click(page, 'Delete');
    await page
      .getByRole('dialog', { name: 'Delete time entry?' })
      .getByRole('button', { name: 'Delete' })
      .press('Enter');
    await page.locator('main').getByText(note, { exact: true }).waitFor({ state: 'detached' });
    await undo.waitFor();
    await page.locator('main h1:focus').waitFor();
  }
  await page.clock.install();
  const note = 'Keyboard sample 0';
  await remove(note);
  for (let i = 0; i < 3 && !(await undo.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  assert.ok(await undo.evaluate((el) => el === document.activeElement), 'Undo must be near the heading');
  await page.clock.fastForward(15000);
  assert.ok(await undo.isVisible(), 'Undo expired while focused');
  await audit('Delete recovery');
  assert.equal(await page.locator('[role="status"] button').count(), 0);
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    assert.ok(
      await page.locator('.undo-notice').evaluate((el) => {
        const style = getComputedStyle(el);
        return parseFloat(style.borderWidth) > 0 && style.borderStyle === 'solid';
      }),
      'Undo notice needs a visible border in forced colors',
    );
  } finally {
    await page.emulateMedia({ forcedColors: 'none' });
  }
  await page.keyboard.press('Enter');
  await page.getByText(note, { exact: true }).waitFor();
  await page.locator('main h1:focus').waitFor();
  const restored = (await getState(page)).entries.find((e) => e.note === note);
  const original = entries.find((e) => e.note === note);
  assert.deepEqual(restored, { ...original, id: restored.id });
  await remove(note);
  await click(page, 'Dismiss undo');
  assert.ok(!(await undo.count()));
  await page.locator('main h1:focus').waitFor();
  await remove('Keyboard sample 1');
  assert.equal(await announcement.textContent(), 'Time entry deleted. Undo is available.');
  await remove('Keyboard sample 2');
  assert.equal(await announcement.textContent(), '2 time entries deleted. Undo restores the last entry.');
  await undo.press('Enter');
  await page.getByText('Keyboard sample 2', { exact: true }).waitFor();
  assert.equal(await page.getByText('Keyboard sample 1', { exact: true }).count(), 0);
  assert.equal(await undo.count(), 0);
  await remove('Keyboard sample 2');
  assert.equal(await announcement.textContent(), 'Time entry deleted. Undo is available.');
  await click(page, 'Add time');
  await click(page, 'Cancel');
  await undo.waitFor();
  await click(page, 'Today');
  await click(page, 'Timers');
  await click(page, 'Time entries');
  await undo.waitFor();
  await click(page, 'Timers');
  await click(page, 'Start Studio');
  await page.getByRole('button', { name: 'Stop Studio' }).waitFor();
  await click(page, 'Stop Studio');
  await click(page, 'Time entries');
  assert.ok(!(await undo.count()), 'Another revision must invalidate the deleted entry');
}
