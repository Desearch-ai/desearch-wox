# Desearch for Wox

Search the web from Wox, read matching passages, and open sources in your default browser.

## Install and configure

Use [Wox 2.5.1 or later](https://github.com/Wox-launcher/Wox/releases/tag/v2.5.1) on macOS or Linux with Node.js 20.18.1 or later. In Wox, open **Settings → Plugins → Runtime Settings** to verify the Node.js version or set the path to its executable. On Linux, `xdg-open` must be installed at `/usr/bin/xdg-open`.

Get your API key from [Desearch Console](https://console.desearch.ai/?utm_source=github&utm_medium=referral&utm_campaign=2026-12-desearch-wox). Quit Wox completely from its menu so that its next process inherits the key. On macOS, run this in Terminal and enter the key at the hidden prompt.

```sh
bash -c '
  set +x
  IFS= read -rs -p "Desearch API key: " DESEARCH_API_KEY || exit 1
  printf "\n"
  test -n "$DESEARCH_API_KEY" || exit 1
  export DESEARCH_API_KEY
  exec "$1"
' wox /Applications/Wox.app/Contents/MacOS/wox
```

On Linux, run the same command with the last path replaced by the absolute path to your Wox executable or AppImage. Run it from a terminal in your desktop session. The key is in the Wox process environment for this session. Only use plugins you trust because they may share that environment. Repeat the hidden prompt after quitting Wox.

In your file manager, double-click `wox.plugin.desearch.wox` and confirm **Install** in Wox. On macOS, the same [local installer](https://www.woxlauncher.com/guide/plugins/system/wpm.html) opens with the following command from the directory containing the package.

```sh
open "$PWD/wox.plugin.desearch.wox"
```

## Search

1. In Wox, type `desearch Wikimedia Commons public domain guide`.
2. Press Enter on **Search Desearch** to send the query.
3. Select a result and press Enter on **Open source** to open its website.

Each submitted search sends its text and your API key to the [Desearch Search API](https://www.desearch.ai/docs/guide/apis/search-api?utm_source=github&utm_medium=referral&utm_campaign=2026-12-desearch-wox) over HTTPS. The plugin requests up to 10 web results in fast mode. Each submission is subject to the [API pricing](https://www.desearch.ai/pricing?utm_source=github&utm_medium=referral&utm_campaign=2026-12-desearch-wox). Typing alone sends no request. The plugin keeps results in memory and stores no key. Wox can retain your launcher query in its own history. Opening a result visits the source website directly. Review the [Desearch privacy policy](https://www.desearch.ai/privacy?utm_source=github&utm_medium=referral&utm_campaign=2026-12-desearch-wox).

## Uninstall and remove the key

In Wox, type `wpm uninstall Desearch`, select Desearch, and confirm removal. Quit Wox completely to clear the inherited key. Manage or revoke the key in Desearch Console. For help, visit [Desearch Support](https://www.desearch.ai/contact?utm_source=github&utm_medium=referral&utm_campaign=2026-12-desearch-wox).

On Linux, Wox needs `gio` or `trash-put` to move the plugin to the system trash.

## Build from source

Install Node.js 20.18.1 or later, pnpm 12.26.0, Python 3 and Make. From a clean checkout, run the following commands. `make package` builds a ZIP-format `.wox` package with its manifest, JavaScript and icon. Its filename stays the same across releases.

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
make test
make lint
make package
unzip -t wox.plugin.desearch.wox
shasum -a 256 wox.plugin.desearch.wox
```
