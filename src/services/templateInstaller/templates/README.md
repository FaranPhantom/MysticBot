# MysticBot templates

Each template lives in its own folder and contains a `template.json` manifest.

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

## Automated embeds

Templates can define messages in an `embeds` array. Each embed needs a unique
`key` and a `channel` that matches a channel key in the same template.
Optional properties include `title`, `description`, `color`, `author`,
`footer`, `thumbnailUrl`, `imageUrl`, `fields`, and `timestamp`.

Example:

```json
{
  "embeds": [
    {
      "key": "welcome",
      "channel": "welcome",
      "title": "Welcome to our server!",
      "description": "Read the rules and introduce yourself.",
      "color": "#5865F2",
      "imageUrl": "https://example.com/welcome-banner.png",
      "fields": [
        {
          "name": "Get started",
          "value": "Read #rules, then say hello.",
          "inline": false
        }
      ],
      "timestamp": true
    }
  ]
}
```

The installer publishes these embeds during `/setup gaming`. Server managers can
run `/embedmanager sync` later to publish missing messages and update existing
managed messages. The manager identifies its messages using a stable marker in
the embed footer, so repeated syncs update the same message rather than posting
duplicates. The bot needs View Channel, Send Messages, Embed Links, and Read
Message History in each target channel.

Image URLs must be publicly reachable HTTP or HTTPS URLs. Local asset upload
support and interactive buttons are not part of this first version.

## Template loader

Use `listTemplates()` to list validated templates, `loadTemplate('gaming')`
to load and validate a manifest, and `readTemplateAsset('gaming', 'welcomeBanner')`
to read an asset as a Buffer.

The loader only reads and validates template data. Discord role, channel, and
message creation is performed by the installer services.
