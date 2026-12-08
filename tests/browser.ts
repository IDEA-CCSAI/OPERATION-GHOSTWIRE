import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chromium, type Page} from 'playwright';
import {createOperation} from '../backend/server.ts';
import {cipherWord, morseChart} from '../shared/morse.ts';
import type {Reply, Snapshot} from '../shared/protocol.ts';

const password = 'isolated-browser-test-password';
const channels = process.argv.slice(2);
for (const channel of channels.length ? channels : ['chrome', 'msedge']) await run(channel);

async function run(channel: string) {
  const browser = await chromium.launch({channel});
  const app = createOperation({password, staticDir: process.env.GHOSTWIRE_STATIC_DIR});
  try {
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const address = app.server.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://localhost:' + address.port;
    const adminContext = await browser.newContext();
    const senderContext = await browser.newContext();
    const spyContext = await browser.newContext();
    const admin = await adminContext.newPage();
    const sender = await senderContext.newPage();
    const spy = await spyContext.newPage();
    await spy.addInitScript(`
      const createOscillator = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function () {
        if (this.state === 'running') document.documentElement.dataset.testRadioAudio = 'playing';
        return createOscillator.call(this);
      };
    `);
    const errors: string[] = [];
    for (const page of [admin, sender, spy]) page.on('pageerror', error => errors.push(error.message));
    const button = (page: Page, name: string) => page.getByRole('button', {name, exact: true});
    const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true});
    [admin, sender, spy].forEach(page => page.setDefaultTimeout(7000));
    await spy.setViewportSize({width: 390, height: 844});
    await spy.goto(base);
    await heading(spy, 'OPERATION GHOSTWIRE').waitFor();
    assert.ok(await spy.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Homepage has no horizontal overflow');
    if (process.env.GHOSTWIRE_TEST_SCREENSHOT && channel === 'chrome') {
      await spy.screenshot({path: process.env.GHOSTWIRE_TEST_SCREENSHOT + '-mobile.png', fullPage: true});
      await sender.goto(base);
      await sender.screenshot({path: process.env.GHOSTWIRE_TEST_SCREENSHOT + '-desktop.png', fullPage: true});
    }
    await spy.goto(base + '/practice');
    await spyContext.setOffline(true);
    await sendKeys(spy, 'SOS');
    await spy.getByText('Exercise complete · SOS').waitFor();
    await spyContext.setOffline(false);
    await verifyKeyboardRepeat(spy);
    await simulateController(spy);
    await admin.goto(base + '/admin');
    await admin.getByLabel('Password').fill(password);
    await button(admin, 'Sign in').click();
    await heading(admin, 'Set up the operation').waitFor();
    await admin.getByLabel('Words per mission').fill('3');
    await admin.getByLabel('Compromise threshold').fill('1');
    const visibility = admin.getByLabel('Ciphertext visibility (seconds)');
    const submission = admin.getByLabel('Intelligence submission window (seconds)');
    assert.equal(await visibility.inputValue(), '10');
    assert.equal(await submission.inputValue(), '40');
    await visibility.fill('4');
    await submission.fill('15');
    await admin.getByLabel('Team cipher').selectOption('Atbash');
    await button(admin, 'Validate configuration').click();
    await admin.getByText('Configuration is valid.').waitFor();
    await button(admin, 'Open lobby').click();
    await heading(admin, 'Mission lobby').waitFor();
    const report = await adminContext.request.get(base + '/api/state');
    const state = await report.json() as Reply<Snapshot>;
    assert.ok(state.ok && state.value.admin);
    const [alpha, bravo, charlie] = state.value.admin.teams;
    for (const [page, code, role] of [[sender, alpha.code, 'Become radio operator'], [spy, bravo.code, 'Become intelligence agent']] as const) {
      await page.goto(base + '/mission');
      await page.getByLabel('Team code').fill(code);
      await button(page, 'Join team').click();
      await heading(page, 'Team briefing').waitFor();
      await button(page, role).click();
      await button(page, page === sender ? 'Release sender role' : 'Leave decoder role').waitFor();
    }
    await button(admin, 'Start operation').click();
    await heading(sender, 'Radio operator').waitFor();
    await heading(spy, 'Intelligence agent').waitFor();
    await admin.getByRole('link', {name: 'Back to home'}).click();
    await heading(admin, 'OPERATION GHOSTWIRE').waitFor();
    await admin.getByRole('link', {name: 'HQ console'}).click();
    await heading(admin, 'Live operations').waitFor();
    await spy.getByRole('link', {name: 'Back to team briefing'}).click();
    await heading(spy, 'Team briefing').waitFor();
    await button(spy, 'Leave decoder role').click();
    await button(spy, 'Become intelligence agent').click();
    await spy.waitForURL('**/mission/decoder');
    await spy.reload();
    await button(spy, 'Mute audio').waitFor();
    await spy.getByLabel('Direct tuning').fill(String(alpha.frequency));
    await button(spy, 'Tune').click();
    await spy.getByText('No signal detected').waitFor();
    const [first, second, third] = alpha.mission;
    await sendKeys(sender, first);
    await spy.getByText('Receiving Morse').waitFor();
    await spy.locator('html[data-test-radio-audio="playing"]').waitFor({state: 'attached'});
    await button(sender, 'Send Word').click();
    await spy.getByText(cipherWord(first, 'Atbash'), {exact: true}).waitFor();
    const firstCard = spy.locator('.capture').filter({hasText: cipherWord(first, 'Atbash')});
    assert.match(await firstCard.innerText(), /Unknown sender/);
    assert.ok(!(await firstCard.innerText()).includes(alpha.name));
    await button(spy, 'Decode').click();
    const dialog = spy.getByRole('dialog', {name: 'Decode interception'});
    await dialog.getByLabel('Decoded word').fill(first);
    const submitIntel = dialog.getByRole('button', {name: 'Submit to HQ'});
    assert.equal(await submitIntel.isDisabled(), true);
    assert.equal(await dialog.getByRole('radio', {name: bravo.name, exact: true}).count(), 0);
    await dialog.getByRole('radio', {name: charlie.name, exact: true}).check();
    await dialog.getByRole('radio', {name: alpha.name, exact: true}).check();
    assert.equal(await dialog.getByRole('radio', {name: charlie.name, exact: true}).isChecked(), false);
    if (process.env.GHOSTWIRE_INTEL_SCREENSHOT && channel === 'chrome')
      await dialog.screenshot({path: process.env.GHOSTWIRE_INTEL_SCREENSHOT, animations: 'disabled'});
    await dialog.getByText('Ciphertext hidden', {exact: true}).waitFor();
    assert.equal(await dialog.getByText(cipherWord(first, 'Atbash'), {exact: true}).count(), 0);
    assert.equal(await dialog.getByLabel('Decoded word').inputValue(), first);
    assert.equal(await submitIntel.isEnabled(), true);
    await submitIntel.click();
    await spy.getByText('Correct team and word', {exact: true}).waitFor();
    await spy.getByText('+55 points', {exact: true}).waitFor();
    await button(spy, 'Mute audio').click();
    await button(spy, 'Enable audio').waitFor();
    await button(admin, 'Pause operation').click();
    await sender.getByText('Headquarters has paused the operation.').waitFor();
    assert.equal(await button(sender, 'Send Word').isDisabled(), true);
    await button(admin, 'Resume operation').click();
    await sender.getByText('Headquarters has paused the operation.').waitFor({state: 'detached'});
    await sender.getByRole('link', {name: 'Back to team briefing'}).click();
    await heading(sender, 'Team briefing').waitFor();
    await button(sender, 'Release sender role').click();
    await button(sender, 'Become radio operator').click();
    await heading(sender, 'Radio operator').waitFor();
    await sendKeys(sender, second[0]);
    await sender.reload();
    await heading(sender, 'Radio operator').waitFor();
    assert.match((await sender.locator('.screen').innerText()).trim(), /Decoded word\s+—/i);
    await sendKeys(sender, second);
    await button(sender, 'Send Word').click();
    await sender.locator('.target').filter({hasText: third}).waitFor();
    await spy.getByText(cipherWord(second, 'Atbash'), {exact: true}).waitFor();
    await button(spy, 'Decode').click();
    await dialog.getByLabel('Decoded word').fill(second);
    await dialog.getByRole('radio', {name: charlie.name, exact: true}).check();
    await submitIntel.click();
    await spy.getByText('Wrong team', {exact: true}).waitFor();
    await spy.getByText('No points awarded', {exact: true}).waitFor();
    assert.equal(await button(spy, 'Decode').isDisabled(), true);
    const previousCookie = (await senderContext.cookies(base)).find(cookie => cookie.name === 'gw_player')!;
    await sender.getByRole('link', {name: 'Back to team briefing'}).click();
    sender.once('dialog', dialog => void dialog.accept());
    await button(sender, 'Leave team').click();
    await heading(sender, 'OPERATION GHOSTWIRE').waitFor();
    assert.equal((await senderContext.cookies(base)).some(cookie => cookie.name === 'gw_player'), false);
    const previousState = await (await adminContext.request.get(base + '/api/state', {
      headers: {Cookie: 'gw_player=' + previousCookie.value},
    })).json() as Reply<Snapshot>;
    assert.ok(previousState.ok && !previousState.value.player);
    await sender.getByRole('link', {name: 'Enter Operation'}).click();
    await sender.getByLabel('Team code').fill(alpha.code);
    await button(sender, 'Join team').click();
    await button(sender, 'Become radio operator').click();
    await heading(sender, 'Radio operator').waitFor();
    await sender.locator('.target').filter({hasText: third}).waitFor();
    await sendKeys(sender, third);
    await button(sender, 'Send Word').click();
    await heading(sender, 'Mission complete').waitFor();
    admin.once('dialog', dialog => void dialog.accept());
    await button(admin, 'End game').click();
    await heading(sender, 'Bravo wins').waitFor();
    await spy.getByText('The operation was terminated by headquarters.').waitFor();
    admin.once('dialog', dialog => void dialog.accept());
    await button(admin, 'Reset operation').click();
    await heading(spy, 'Awaiting orders from headquarters').waitFor();
    await heading(sender, 'Awaiting orders from headquarters').waitFor();
    assert.deepEqual(errors, []);
    console.log(channel + ': navigation, role release, team logout, multiplayer, and reset passed.');
  } finally {
    await browser.close();
    await app.close();
  }
}

async function sendKeys(page: Page, word: string) {
  await page.locator('body').click({position: {x: 1, y: 1}});
  for (const letter of word) {
    const code = morseChart.find(([value]) => value === letter)![1];
    for (const symbol of code) {
      await page.keyboard.press(symbol === '.' ? 'ArrowRight' : 'ArrowLeft');
      await page.waitForTimeout(12);
    }
    await page.keyboard.press('Enter');
    await page.waitForTimeout(12);
  }
}

async function verifyKeyboardRepeat(page: Page) {
  const speed = page.getByRole('slider', {name: 'Repeat speed'});
  const symbols = page.locator('.symbols');
  const clear = page.getByRole('button', {name: 'Clear word'});
  await speed.fill('4');
  assert.equal(await speed.getAttribute('aria-valuetext'), '4 repeats per second');
  await clear.click();
  await page.keyboard.down('ArrowRight');
  await symbols.getByText('··', {exact: true}).waitFor();
  await page.keyboard.up('ArrowRight');
  const released = await symbols.innerText();
  await page.waitForTimeout(300);
  assert.equal(await symbols.innerText(), released);

  await speed.fill('1');
  assert.equal(await speed.getAttribute('aria-valuetext'), '1 repeats per second');
  await clear.click();
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await symbols.getByText('−·', {exact: true}).waitFor();
  await page.keyboard.press('Backspace');
  await symbols.getByText('−', {exact: true}).waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.up('ArrowLeft');
  await page.locator('.screen').getByText('T', {exact: true}).waitFor();
}

async function simulateController(page: Page) {
  // Emulate a USB port while exercising the real browser controller and input code.
  await page.addScriptTag({content: `(() => {
    const serial = new EventTarget();
    let stream;
    const port = {
      open: async ({baudRate}) => {
        if (baudRate !== 115200) throw new Error('Unexpected baud rate');
      },
      close: async () => {},
      readable: new ReadableStream({start: controller => {stream = controller;}}),
    };
    Object.assign(serial, {requestPort: async () => port});
    Object.defineProperty(navigator, 'serial', {configurable: true, value: serial});
    document.addEventListener('ghostwire:test-serial-data', () => {
      for (const text of ['BUT', 'TONS DOT\\r\\nBUTTONS DOT DASH\\nBUTTONS DASH\\nBUTTONS\\nBUTTONS CONFIRM\\n'])
        stream.enqueue(new TextEncoder().encode(text));
    });
    document.addEventListener('ghostwire:test-serial-send', event => stream.enqueue(new TextEncoder().encode(event.detail)));
    document.addEventListener('ghostwire:test-serial-unplug', () => stream.error(new Error('Device unplugged')));
  })();`});
  await page.getByRole('button', {name: 'Clear word'}).click();
  await page.getByRole('button', {name: 'Connect ESP32'}).click();
  await page.getByText('ESP32 connected', {exact: true}).waitFor();
  await page.evaluate(() => document.dispatchEvent(new Event('ghostwire:test-serial-data')));
  await page.locator('.screen').getByText('A', {exact: true}).waitFor();
  await page.getByRole('slider', {name: 'Repeat speed'}).fill('4');
  await page.getByRole('button', {name: 'Clear word'}).click();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('ghostwire:test-serial-send', {detail: 'BUTTONS DOT\n'})));
  await page.locator('.symbols').getByText('··', {exact: true}).waitFor();
  await page.evaluate(() => document.dispatchEvent(new Event('ghostwire:test-serial-unplug')));
  await page.getByText('ESP32 disconnected. Reconnect or use the keyboard.').waitFor();
  const unplugged = await page.locator('.symbols').innerText();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.symbols').innerText(), unplugged);
}
