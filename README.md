# Bank Form Autofill

A Chrome extension that fills bank transfer forms in one click, using the floating bubble or a hotkey.

[![Download](https://img.shields.io/badge/Download-ZIP-1a73e8?style=for-the-badge)](https://github.com/mdshakiburrahman6/Auto-Filler-Extention-v2-firefox/releases/download/v2/Auto-Filler-Extention-v2-firefox.zip)

## Install (Firefox)

1. Download the ZIP above and unzip it.
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped folder. This is the folder that directly contains `manifest.json`.
5. The settings page opens. Enter your bank details and click **Save**.
6. Pin the extension (puzzle icon > pin) so you can reopen settings anytime.

## Use

1. Open the redeem page. A blue ⚡ bubble appears when the bank form is visible.
2. Click the bubble, or press your hotkey (default **Alt + F**, changeable in settings).
3. With 2 or more profiles, the bubble shows a menu so you can pick one.
4. Review the fields, then click **Transfer** yourself.

## All open tabs (bulk)

Open the settings page (extension icon), then in **All open tabs**:

1. **Fill all open tabs** fills the bank form in every open tab that has one, using the active profile. Nothing is submitted.
2. Review the tabs.
3. **Submit filled tabs** clicks Transfer only on tabs that already match the active profile. It asks you to confirm first, waits between submits, skips tabs with a CAPTCHA, and never submits the same tab twice.

A floating **⚡ All open tabs** panel also appears at the bottom-left of any page with a bank form (when the bubble is shown). It has the same Fill all and Submit all buttons, plus counters:

- **Form tabs found:** open tabs that have the bank form.
- **Filled:** tabs currently holding the active profile's values.
- **Submitted:** transfers clicked in total. Press **Reset** to zero the counters.

Tabs that were open before the extension was loaded or updated must be reloaded before the bulk buttons can reach them.

## Notes

- Your details are stored only in your browser's extension storage.
- Never commit real bank details to this repository.