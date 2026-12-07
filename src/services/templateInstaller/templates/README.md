# MysticBot templates

Each template lives in its own folder and contains a `template.json` manifest.

Example:

```text
templates/
  gaming/
    template.json
    assets/
      welcome-banner.png
      rules-banner.png
```

The manifest's `assets` object maps stable asset keys to paths relative to that
template folder:

```json
{
  "assets": {
    "welcomeBanner": "assets/welcome-banner.png",
    "rulesBanner": "assets/rules-banner.png"
  }
}
```

Use `listTemplates()` to list validated templates, `loadTemplate('gaming')`
to load and validate a manifest, and `readTemplateAsset('gaming', 'welcomeBanner')`
to read an asset as a Buffer.

The loader only reads and validates template data. It does not create Discord
roles, channels, messages, or change a guild. That separation lets the installer
consume the same template definitions later without coupling file loading to
Discord API actions.
