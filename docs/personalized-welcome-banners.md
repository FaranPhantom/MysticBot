# Personalized Welcome Banners

MysticBot generates a 1200 × 400 PNG welcome banner whenever a member joins a server with the welcome system enabled.

The banner includes:
- The joining member's Discord avatar.
- Their display name.
- The server name.
- The updated member count.
- A built-in gradient background, or the configured welcome image as a background.

## Setup

1. Run `/welcome setup`.
2. Choose the destination text channel and enter the welcome message.
3. Optionally provide an image URL. This image is used as the banner background.
4. Enable ping if you want the joining member mentioned.

Use `/greet dashboard` to change the welcome channel, message, background image, and ping behavior.

The bot needs View Channel, Send Messages, Attach Files, and Embed Links in the welcome channel for the full banner embed. If Embed Links is unavailable but Attach Files is granted, MysticBot sends the generated banner as an image attachment with the welcome text. If Attach Files is unavailable, it falls back to a text welcome (or the configured static image when embeds are available).

## Runtime dependency

The banner renderer uses `@napi-rs/canvas`. After pulling this feature branch, run:

```cmd
npm install
```

This installs the renderer and updates the local npm lockfile. Restart MysticBot after installation.

## Notes

- Banner generation happens at join time; no third-party image-generation API or paid service is used.
- If a custom background cannot be loaded, the renderer uses its built-in gradient.
- If banner rendering fails, the join pipeline continues and the normal welcome message is sent.
