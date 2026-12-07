# MysticBot Server Templates

The `/template` command stores reusable server snapshots in MysticBot's database, scoped to the Discord user who created them.

## Commands

- `/template save name:<name> description:<optional>` — capture the current server.
- `/template list` — list your saved templates.
- `/template apply name:<name>` — review a confirmation prompt, then restore the template into the current server.
- `/template rename name:<current> new_name:<new>` — rename a saved template.
- `/template modify name:<template> section:<description|channel|role|embed> value:<new value>` — edit the description, or edit a channel/role/embed by supplying its target and field.
- `/template delete name:<template>` — delete a saved template.

For `modify`:
- Description: set `section=description`; the value becomes the template description.
- Channel: set `section=channel`, target to the saved channel name, and field to `name` or `topic`.
- Role: set `section=role`, target to the saved role name, and field to `name`.
- Embed: set `section=embed`, target to the embed key, and field to `title` or `description`.

## Captured data

- Non-managed roles, their names, colors, permissions, hoist and mentionable settings.
- Categories and supported channels, topics, slowmode, voice settings and role-based permission overwrites.
- MysticBot guild configuration, welcome configuration and leveling configuration.
- Supported feature setup records: application roles/settings, per-role application settings, Join-to-Create configuration and channel mappings, server counter configuration, and reaction-role panel configuration when its source bot embed message was captured.
- MysticBot-authored embeds found in the most recent 100 messages per accessible text channel.
- Discord Community Onboarding payload, when the bot can read it.

## Restore behavior and limitations

- Existing matching roles and channels are reused and updated; missing ones are created. The command never deletes server resources.
- Applying a template requires Manage Roles, Manage Channels and Manage Server permissions. Discord role hierarchy still applies; roles above the bot's highest role cause a safe preflight failure before deletion.
- Destination IDs are remapped to the newly created/reused roles and channels.
- Community Onboarding restore is best-effort. The destination server must meet Discord's Community/Onboarding requirements; Discord can reject a payload that is invalid for that server.
- Member-specific permission overwrites, messages from other users, member data, threads, server ownership, and private settings from external bots are not copied.
- Feature configuration snapshots deliberately exclude member progress and activity records, including active tickets, warnings, economy balances, birthdays, and application submissions. Reaction-role records are restored only when the related bot-authored embed message was captured and recreated; otherwise that record is skipped.
- Only MysticBot-authored embeds from the most recent 100 messages in each accessible text channel are captured. Only link-style buttons are preserved; interactive custom-ID buttons need their own destination handlers.
- MysticBot slash commands are registered by the MysticBot application, not copied per server. Per-server command permissions and command-specific settings are not yet included in this first implementation.
- The snapshot stores configuration, not the bot's secret tokens or credentials.

## Storage

Templates are stored under `mysticbot:server-templates:<creator-user-id>:<template-id>`. This makes the template library private to its creator and persistent when the configured database is persistent. If MysticBot falls back to in-memory storage, template save/list/edit/apply operations are blocked with a clear error instead of pretending the data is persistent. Configure a working PostgreSQL connection with `POSTGRES_URL` or `DATABASE_URL`, then restart and confirm the startup log reports PostgreSQL as fully operational. Templates previously saved only in memory are already lost and must be saved again after PostgreSQL is working.


## Clean replacement scope

The apply operation resets the supported MysticBot guild configuration to validated defaults (without deleting the underlying PostgreSQL guild record), clears welcome, leveling, and the supported portable feature configuration keys, then restores those settings from the snapshot when present. The portable feature-key allowlist is intentionally narrow so user/activity records are not transferred. It also attempts to restore captured Community Onboarding. It does not reset every possible Discord server setting, external bot configuration, member-specific data, or Discord-managed integrations. If onboarding is unavailable in the saved template or Discord rejects the payload, existing onboarding settings may remain unchanged.
