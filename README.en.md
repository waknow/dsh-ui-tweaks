# @waknow/dsh-ui-tweaks

> English · [中文说明](README.md)

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) plugin bundle that collects independent UI tweaks for the Web GUI. Every theme is a separate plugin package with its own enable switch; this bundle installs them as rows on the **Plugins** page.

## Themes

| Theme | Package | What it does |
| --- | --- | --- |
| Web icon indicator | [`dsh-web-icon-indicator`](https://github.com/waknow/dsh-web-icon-indicator) | Mirrors session state (idle / running / asking / done) onto the browser tab favicon, with configurable colors and effects, and shows the active agent count when several agents are busy. |
| Auto-pinned workspaces | `dsh-auto-pin-workspaces` | Automatically places workspaces with recent session activity at the top of the workspace list with a stable pinned order, and lets them leave when inactive. Workspace hover buttons and the row menu offer manual pin/unpin; manual pins stay permanently. |

## Install

From npm:

```sh
dsh plugin --profile web add @waknow/dsh-ui-tweaks
```

From GitHub:

```sh
dsh plugin --profile web add github:waknow/dsh-ui-tweaks
```

From a local checkout:

```sh
npm install
dsh plugin --profile web add /absolute/path/to/dsh-ui-tweaks
```

A linked local checkout uses its own `node_modules`, so run `npm install` in this repository first.

After installing, open **Settings → Plugins**, select the **UI tweaks** bundle, and turn individual themes on or off. Each theme keeps its own configuration; open that theme's page to change its colors, effects, or timings.

Installing the bundle and installing a single theme directly are both supported. Do not enable both at once for the same theme: they mount the same plugin row.

## Adding a theme

Each theme ships as its own package because DSH attaches a package's browser half only to the row that names the bare package. That is what lets every theme keep an independent switch on the Plugins page.

1. Publish the theme as a DSH plugin package. A theme with browser UI declares `dsh.client` and exports `./client`; it may also declare its own `dsh.bundle.patch`.
2. Add the package to `dependencies` in `package.json`.
3. Insert its plugin row into `cordis.patch.yml`. Use the `id` and `name` from the theme's own patch when it has one; otherwise use the package name as both.
4. Add the theme to the table in `README.md` (Chinese) and `README.en.md` (English).
5. Run `npm install` and then `npm test`.

Keep each theme's version independent. This bundle's version describes the collection, not the individual themes.

## Development

Requires DSH `^0.3.0-rc.3`. There is no build step: the package is plain ESM, locale JSON, the bundle patch, and an SVG icon.

```sh
npm install
npm test
```

`npm test` verifies the bundle manifest, the patch rows, the locale metadata, the icon, the installed theme packages, and that both READMEs list every theme.

## License

[MIT](LICENSE)
