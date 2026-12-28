# Video Actions

A Chrome extension that expands videos to fill the browser tab on YouTube and other websites.

## Controls

- Click the expand or restore icon to resize a video.
- Press **Escape** to restore, or to expand when one video can be clearly identified.
- On YouTube, **Alt+T** also toggles viewport mode and **Shift+Escape** toggles theater mode.
- On YouTube Shorts, **Space** toggles play/pause.

Your scroll position is preserved when restoring the page.

## Ignored sites

The controls are turned off on these sites:

- Instagram
- TikTok
- Facebook

To ignore more sites, add match patterns to `exclude_matches` in `manifest.json` and reload the extension.

## Install

Requires Chrome 119 or newer. Open `chrome://extensions/`, enable **Developer mode**, select **Load unpacked**, and choose this folder.

After updates, reload the extension and refresh your video tabs.
