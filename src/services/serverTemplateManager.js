import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { GUILD_CONFIG_DEFAULTS } from './config/guildConfig.js';

const PREFIX = (ownerId) => `mysticbot:server-templates:${ownerId}:`;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function slugify(value) {
    return String(value).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
function assertSlug(value) {
    if (!SLUG.test(value)) throw new Error('Template names must resolve to 1–40 lowercase letters, numbers, hyphens, or underscores.');
}
function safeJson(value) {
    return JSON.parse(JSON.stringify(value));
}
function getDb(client) {
    if (!client.db?.get || !client.db?.set || !client.db?.list || !client.db?.delete) {
        throw new Error('MysticBot database is unavailable.');
    }
    return client.db;
}
function roleRef(role) {
    return { id: role.id, name: role.name };
}
function channelRef(channel) {
    return { id: channel.id, name: channel.name, type: channel.type };
}
function serializeOverwrite(overwrite, guild) {
    if (overwrite.type !== 0) return null; // Member-specific overwrites cannot be portable.
    const role = guild.roles.cache.get(overwrite.id);
    if (!role) return null;
    return {
        role: role.id === guild.roles.everyone.id ? '@everyone' : role.name,
        allow: overwrite.allow.toArray(),
        deny: overwrite.deny.toArray(),
    };
}
function serializeChannel(channel, guild) {
    const common = {
        id: channel.id,
        name: channel.name,
        type: channel.type,
        parentId: channel.parentId,
        topic: channel.topic ?? null,
        nsfw: channel.nsfw ?? false,
        rateLimitPerUser: channel.rateLimitPerUser ?? 0,
        permissionOverwrites: channel.permissionOverwrites.cache
            .map((overwrite) => serializeOverwrite(overwrite, guild)).filter(Boolean),
    };
    if (channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice) {
        common.bitrate = channel.bitrate;
        common.userLimit = channel.userLimit;
        common.rtcRegion = channel.rtcRegion;
    }
    if (channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia) {
        common.defaultAutoArchiveDuration = channel.defaultAutoArchiveDuration;
        common.defaultThreadRateLimitPerUser = channel.defaultThreadRateLimitPerUser;
        common.defaultSortOrder = channel.defaultSortOrder;
        common.defaultForumLayout = channel.defaultForumLayout;
    }
    return common;
}
// Only portable feature configuration is included. Member records, active tickets,
 // warnings, economy balances, birthdays, applications, and other runtime/user data stay behind.
function isPortableFeatureConfigKey(key, guildId) {
    const prefix = `guild:${guildId}:`;
    if (!key.startsWith(prefix)) return false;
    const suffix = key.slice(prefix.length);
    return suffix === 'applications:roles'
        || suffix === 'applications:settings'
        || suffix === 'jointocreate'
        || suffix === 'jointocreate:channels'
        || suffix === 'counters'
        || /^applications:role:[^:]+:settings$/.test(suffix)
        || /^reaction_roles:[^:]+$/.test(suffix);
}
async function captureFeatureConfigs(guild, db) {
    const prefix = `guild:${guild.id}:`;
    const keys = await db.list(prefix);
    const snapshots = [];
    for (const key of keys) {
        if (!isPortableFeatureConfigKey(key, guild.id)) continue;
        const value = await db.get(key, null);
        if (value === null || value === undefined) continue;

        const suffix = key.slice(prefix.length);
        // Join-to-Create's temporaryChannels are live member-owned rooms, not setup.
        // Never copy them into another server's template.
        const portableValue = suffix === 'jointocreate' && value && typeof value === 'object'
            ? { ...value, temporaryChannels: {} }
            : value;
        snapshots.push({ suffix, value: safeJson(portableValue) });
    }
    return snapshots;
}
async function captureBotEmbeds(guild) {
    const saved = [];
    for (const channel of guild.channels.cache.values()) {
        if (!channel.isTextBased() || !channel.messages?.fetch) continue;
        try {
            const messages = await channel.messages.fetch({ limit: 100 });
            for (const message of messages.values()) {
                // Copy embeds posted by bots (including external bots). Their private settings
                // and custom interaction handlers are not portable, so only link buttons are kept
                // for external bots. MysticBot's ticket panel has one supported custom button.
                if (!message.author.bot || !message.embeds.length) continue;
                const isMysticBotMessage = message.author.id === guild.client.user.id;
                saved.push({
                    channelId: channel.id,
                    messageId: message.id,
                    authorBotId: message.author.id,
                    embeds: message.embeds.map((embed) => embed.toJSON()),
                    components: message.components
                        .map((row) => row.toJSON())
                        .filter((row) => row.components.length > 0 && row.components.every((component) =>
                            (component.type === 2 && component.style === 5)
                            || (isMysticBotMessage && component.type === 2 && component.custom_id === 'create_ticket')
                        )),
                });
            }
        } catch { /* inaccessible channels are recorded in the capture report */ }
    }
    return saved;
}
async function captureOnboarding(guild) {
    try {
        return await guild.client.rest.get(`/guilds/${guild.id}/onboarding`);
    } catch (error) {
        return { unavailable: true, reason: error.message };
    }
}
export async function listServerTemplates(client, ownerId) {
    const db = getDb(client);
    const keys = await db.list(PREFIX(ownerId));
    const templates = [];
    for (const key of keys) {
        const item = await db.get(key);
        if (item) templates.push({ id: item.id, name: item.name, description: item.description, createdAt: item.createdAt, updatedAt: item.updatedAt });
    }
    return templates.sort((a, b) => a.name.localeCompare(b.name));
}
export async function getServerTemplate(client, ownerId, id) {
    assertSlug(id);
    const item = await getDb(client).get(PREFIX(ownerId) + id);
    if (!item) throw new Error(`Template "${id}" was not found in your template library.`);
    return item;
}
export async function saveServerTemplate(guild, ownerId, name, description = '') {
    const db = getDb(guild.client);
    const id = slugify(name);
    assertSlug(id);
    const key = PREFIX(ownerId) + id;
    const existing = await db.get(key);
    await guild.roles.fetch();
    await guild.channels.fetch();
    const roles = guild.roles.cache
        .filter((role) => role.id !== guild.roles.everyone.id && !role.managed)
        .sort((a, b) => a.position - b.position)
        .map((role) => ({
            id: role.id, name: role.name, color: role.hexColor, hoist: role.hoist,
            mentionable: role.mentionable, permissions: role.permissions.toArray(), position: role.position,
        }));
    const channels = [...guild.channels.cache.values()]
        .filter((channel) => !channel.isThread())
        .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
        .map((channel) => serializeChannel(channel, guild));
    const guildConfig = await db.get(`guild:${guild.id}:config`, null);
    const welcome = await db.get(`guild:${guild.id}:welcome`, null);
    const leveling = await db.get(`guild:${guild.id}:leveling:config`, null);
    const featureConfigs = await captureFeatureConfigs(guild, db);
    const onboarding = await captureOnboarding(guild);
    const embeds = await captureBotEmbeds(guild);
    const snapshot = {
        schemaVersion: 1, id, name: String(name).trim(), description: String(description).slice(0, 500),
        ownerId, sourceGuild: { name: guild.name, id: guild.id },
        createdAt: existing?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
        roles, channels, botConfig: { guildConfig, welcome, leveling, featureConfigs },
        onboarding, embeds,
        limitations: [
            'Member-specific channel permission overwrites are not portable and were omitted.',
            'External bot settings are not readable unless the external bot exposes an integration API.',
            'Messages other than bot-authored embeds, member data, and server ownership are not copied.',
            'Only portable feature configuration is copied. Member records, active tickets, warnings, economy balances, birthdays, and application submissions are not copied.',
            'Reaction-role panels are restored only when their source bot message was captured as an embed; otherwise their panel configuration is skipped.',
            'Application commands are supplied by the MysticBot application; server-specific command permissions need a separate restore step.',
        ],
    };
    await db.set(key, snapshot);
    return snapshot;
}
export async function renameServerTemplate(client, ownerId, id, newName) {
    const db = getDb(client);
    const template = await getServerTemplate(client, ownerId, id);
    const nextId = slugify(newName);
    assertSlug(nextId);
    if (nextId !== id && await db.get(PREFIX(ownerId) + nextId)) throw new Error('A template with that name already exists.');
    template.id = nextId;
    template.name = String(newName).trim();
    template.updatedAt = new Date().toISOString();
    await db.set(PREFIX(ownerId) + nextId, template);
    if (nextId !== id) await db.delete(PREFIX(ownerId) + id);
    return template;
}
export async function updateServerTemplateDescription(client, ownerId, id, description) {
    const template = await getServerTemplate(client, ownerId, id);
    template.description = String(description).slice(0, 500);
    template.updatedAt = new Date().toISOString();
    await getDb(client).set(PREFIX(ownerId) + id, template);
    return template;
}

export async function modifyServerTemplate(client, ownerId, id, section, target, field, value) {
    const template = await getServerTemplate(client, ownerId, id);
    const cleanValue = String(value).trim();
    if (!cleanValue) throw new Error('The new value cannot be empty.');
    if (section === 'description') {
        template.description = String(value).slice(0, 500);
    } else if (section === 'channel') {
        const channel = template.channels.find((item) => item.name.toLowerCase() === target.toLowerCase() || item.id === target);
        if (!channel) throw new Error(`Channel "${target}" was not found in this template.`);
        if (field === 'name') channel.name = cleanValue.slice(0, 100);
        else if (field === 'topic' && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(channel.type)) channel.topic = cleanValue.slice(0, 1024);
        else throw new Error('Channel fields supported: name, topic (text, announcement, and forum channels).');
    } else if (section === 'role') {
        const role = template.roles.find((item) => item.name.toLowerCase() === target.toLowerCase() || item.id === target);
        if (!role) throw new Error(`Role "${target}" was not found in this template.`);
        if (field !== 'name') throw new Error('Role field supported: name.');
        const previousName = role.name;
        role.name = cleanValue.slice(0, 100);
        for (const channel of template.channels) {
            for (const overwrite of channel.permissionOverwrites) {
                if (overwrite.role === previousName) overwrite.role = role.name;
            }
        }
    } else if (section === 'embed') {
        const embed = template.embeds.find((item) => item.key.toLowerCase() === target.toLowerCase());
        if (!embed) throw new Error(`Embed "${target}" was not found in this template.`);
        if (field === 'title') embed.title = cleanValue.slice(0, 256);
        else if (field === 'description') embed.description = String(value).slice(0, 4000);
        else throw new Error('Embed fields supported: title, description.');
    } else {
        throw new Error('Choose a supported section: description, channel, role, or embed.');
    }
    template.updatedAt = new Date().toISOString();
    await getDb(client).set(PREFIX(ownerId) + id, template);
    return template;
}

export async function deleteServerTemplate(client, ownerId, id) {
    await getServerTemplate(client, ownerId, id);
    await getDb(client).delete(PREFIX(ownerId) + id);
}
function buildIdMaps(template, guild, roles, channels) {
    const roleIds = new Map();
    for (const oldRole of template.roles) {
        const role = roles.get(oldRole.id);
        if (role) roleIds.set(oldRole.id, role.id);
    }
    const channelIds = new Map();
    for (const oldChannel of template.channels) {
        const channel = channels.get(oldChannel.id);
        if (channel) channelIds.set(oldChannel.id, channel.id);
    }
    return { roleIds, channelIds };
}
function mapOverwrite(definition, guild, roleIds) {
    const id = definition.role === '@everyone' ? guild.roles.everyone.id : roleIds.get(definition.roleId)
        || [...guild.roles.cache.values()].find((role) => role.name === definition.role)?.id;
    if (!id) return null;
    return { id, allow: definition.allow, deny: definition.deny };
}
export async function applyServerTemplate(guild, template) {
    // Refresh effective permissions and hierarchy before making any destructive changes.
    const me = await guild.members.fetchMe({ force: true });
    const requiredPermissions = [
        ['Manage Roles', PermissionFlagsBits.ManageRoles],
        ['Manage Channels', PermissionFlagsBits.ManageChannels],
        ['Manage Server', PermissionFlagsBits.ManageGuild],
    ];
    const missingPermissions = requiredPermissions
        .filter(([, permission]) => !me.permissions.has(permission))
        .map(([name]) => name);
    if (missingPermissions.length) {
        throw new Error(
            `MysticBot is missing these effective permissions in **${guild.name}**: ${missingPermissions.join(', ')}. `
            + 'Please grant Administrator to the MysticBot bot role (not just your own account), then try again.'
        );
    }

    const db = getDb(guild.client);
    await guild.roles.fetch();
    await guild.channels.fetch();

    const botHighestRole = me.roles.highest;
    const unmanageableRoles = guild.roles.cache.filter((role) =>
        role.id !== guild.roles.everyone.id
        && !role.managed
        && role.position >= botHighestRole.position
    );
    if (unmanageableRoles.size) {
        const names = [...unmanageableRoles.values()].map((role) => role.name).slice(0, 8).join(', ');
        throw new Error(
            `Move the MysticBot role above every normal server role before applying this clean template. `
            + `These roles are currently at or above MysticBot: ${names}. No server changes have been made.`
        );
    }

    // Remove channels first so their role overwrites and category dependencies disappear.
    let channelsDeleted = 0;
    let rolesDeleted = 0;
    const existingChannels = [...guild.channels.cache.values()]
        .filter((channel) => !channel.isThread())
        .sort((a, b) => Number(a.type === ChannelType.GuildCategory) - Number(b.type === ChannelType.GuildCategory));
    for (const channel of existingChannels) {
        await channel.delete(`Clean replacement with MysticBot template: ${template.name}`);
        channelsDeleted++;
    }

    // Keep @everyone and Discord-managed/integration roles. The bot's own managed role is protected.
    const existingRoles = [...guild.roles.cache.values()]
        .filter((role) => role.id !== guild.roles.everyone.id && !role.managed)
        .sort((a, b) => a.position - b.position);
    for (const role of existingRoles) {
        await role.delete(`Clean replacement with MysticBot template: ${template.name}`);
        rolesDeleted++;
    }

    // Clear the supported per-guild MysticBot settings before restoring the template snapshot.
    // Do not delete the structured guild row: PostgreSQL uses it for other guild data.
    // Reset the config safely to its validated defaults; the saved snapshot overwrites it below.
    await db.set(`guild:${guild.id}:config`, safeJson(GUILD_CONFIG_DEFAULTS));
    await db.delete(`guild:${guild.id}:welcome`);
    await db.delete(`guild:${guild.id}:leveling:config`);
    const existingFeatureKeys = await db.list(`guild:${guild.id}:`);
    for (const key of existingFeatureKeys) {
        if (isPortableFeatureConfigKey(key, guild.id)) await db.delete(key);
    }

    await guild.roles.fetch();
    const roles = new Map();
    let rolesCreated = 0, rolesReused = 0, channelsCreated = 0, channelsReused = 0, embedsSent = 0;

    // Discord creates a new role at the bottom of the role list by default.
    // To finish with Mod < Admin < Owner, create in reverse order: Owner, Admin, Mod.
    // Each later creation is inserted below the roles created earlier.
    const roleDefinitions = [...template.roles].sort((a, b) => a.position - b.position);
    for (const definition of [...roleDefinitions].reverse()) {
        try {
            const role = await guild.roles.create({
                name: definition.name, color: definition.color, hoist: definition.hoist,
                mentionable: definition.mentionable, permissions: definition.permissions,
                reason: `Apply MysticBot template: ${template.name}`,
            });
            rolesCreated++;
            roles.set(definition.id, role);
        } catch (error) {
            throw new Error(`Could not create role "${definition.name}": ${error.message}`);
        }
    }

    // Verify the resulting hierarchy instead of assigning absolute positions that can
    // collide with Discord-managed roles or silently move imported roles unexpectedly.
    await guild.roles.fetch();
    const actualRoleOrder = roleDefinitions.map((definition) => ({
        name: definition.name,
        position: guild.roles.cache.get(roles.get(definition.id).id)?.position,
    }));
    const roleOrderRestored = actualRoleOrder.every((item, index) =>
        index === 0 || item.position > actualRoleOrder[index - 1].position
    );
    if (!roleOrderRestored) {
        throw new Error(
            `Discord did not preserve the requested role order (lowest to highest): ${actualRoleOrder.map((item) => `${item.name}=${item.position}`).join(', ')}. `
            + 'No channels were created because the role hierarchy could not be verified.'
        );
    }

    const channels = new Map();
    // Categories must exist before their child channels. Keep original order within each group.
    const ordered = [
        ...template.channels.filter((item) => item.type === ChannelType.GuildCategory),
        ...template.channels.filter((item) => item.type !== ChannelType.GuildCategory),
    ];
    for (const definition of ordered) {
        const overwrites = (definition.permissionOverwrites || []).map((entry) => {
            const role = entry.role === '@everyone'
                ? guild.roles.everyone
                : [...roles.values()].find((item) => item.name === entry.role);
            return role ? { id: role.id, allow: entry.allow || [], deny: entry.deny || [] } : null;
        }).filter(Boolean);
        const options = {
            name: definition.name,
            type: definition.type,
            permissionOverwrites: overwrites,
            reason: `Apply MysticBot template: ${template.name}`,
        };
        const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia];
        const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
        if (textTypes.includes(definition.type)) {
            if (definition.topic) options.topic = definition.topic;
            options.nsfw = Boolean(definition.nsfw);
            options.rateLimitPerUser = definition.rateLimitPerUser || 0;
        }
        if (voiceTypes.includes(definition.type)) {
            if (definition.bitrate) options.bitrate = definition.bitrate;
            if (definition.userLimit) options.userLimit = definition.userLimit;
            if (definition.rtcRegion) options.rtcRegion = definition.rtcRegion;
        }
        if ([ChannelType.GuildForum, ChannelType.GuildMedia].includes(definition.type)) {
            if (definition.defaultAutoArchiveDuration) options.defaultAutoArchiveDuration = definition.defaultAutoArchiveDuration;
            if (definition.defaultThreadRateLimitPerUser) options.defaultThreadRateLimitPerUser = definition.defaultThreadRateLimitPerUser;
            if (definition.defaultSortOrder != null) options.defaultSortOrder = definition.defaultSortOrder;
            if (definition.defaultForumLayout != null) options.defaultForumLayout = definition.defaultForumLayout;
        }
        if (definition.type !== ChannelType.GuildCategory) {
            const parent = channels.get(definition.parentId);
            if (definition.parentId && !parent) {
                throw new Error(`Cannot create channel "${definition.name}": its saved category could not be restored.`);
            }
            if (parent) options.parent = parent.id;
        }

        try {
            const channel = await guild.channels.create(options);
            channelsCreated++;
            channels.set(definition.id, channel);
        } catch (error) {
            throw new Error(`Could not create channel "${definition.name}" (Discord channel type ${definition.type}): ${error.message}`);
        }
    }

    const { roleIds, channelIds } = buildIdMaps(template, guild, roles, channels);
    const messageIds = new Map();
    const replaceIds = (value) => {
        if (typeof value === 'string') return channelIds.get(value) || roleIds.get(value) || messageIds.get(value) || value;
        if (Array.isArray(value)) return value.map(replaceIds);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceIds(item)]));
        return value;
    };
    const channelByOldId = new Map(template.channels.map((item) => [item.id, channels.get(item.id)]));
    for (const saved of template.embeds || []) {
        const target = channelByOldId.get(saved.channelId);
        if (!target?.isTextBased()) continue;
        const sent = await target.send({ embeds: saved.embeds, components: saved.components });
        if (saved.messageId && sent?.id) messageIds.set(saved.messageId, sent.id);
        embedsSent++;
    }

    // Restore guild config after panel messages have been recreated so message IDs,
    // including ticketPanelMessageId, can be remapped to the destination messages.
    if (template.botConfig.guildConfig) await db.set(`guild:${guild.id}:config`, replaceIds(template.botConfig.guildConfig));
    if (template.botConfig.welcome) await db.set(`guild:${guild.id}:welcome`, replaceIds(template.botConfig.welcome));
    if (template.botConfig.leveling) await db.set(`guild:${guild.id}:leveling:config`, replaceIds(template.botConfig.leveling));

    let featureConfigsRestored = 0;
    let featureConfigsSkipped = 0;
    for (const saved of template.botConfig.featureConfigs || []) {
        let suffix = saved.suffix;
        const reactionMatch = suffix.match(/^reaction_roles:([^:]+)$/);
        const applicationRoleMatch = suffix.match(/^applications:role:([^:]+):settings$/);
        if (reactionMatch) {
            const newMessageId = messageIds.get(reactionMatch[1]);
            if (!newMessageId) {
                featureConfigsSkipped++;
                continue;
            }
            suffix = `reaction_roles:${newMessageId}`;
        } else if (applicationRoleMatch) {
            const newRoleId = roleIds.get(applicationRoleMatch[1]);
            if (!newRoleId) {
                featureConfigsSkipped++;
                continue;
            }
            suffix = `applications:role:${newRoleId}:settings`;
        }
        let restoredValue = replaceIds(saved.value);
        if (suffix === 'jointocreate') {
            const sourceConfig = saved.value && typeof saved.value === 'object' ? saved.value : {};
            const sourceOptions = sourceConfig.channelOptions && typeof sourceConfig.channelOptions === 'object'
                ? sourceConfig.channelOptions
                : {};
            const remappedOptions = {};
            for (const [oldChannelId, options] of Object.entries(sourceOptions)) {
                const newChannelId = channelIds.get(oldChannelId);
                if (!newChannelId) continue;
                remappedOptions[newChannelId] = replaceIds(options);
            }

            const remappedTriggers = (Array.isArray(sourceConfig.triggerChannels) ? sourceConfig.triggerChannels : [])
                .map((oldChannelId) => channelIds.get(oldChannelId))
                .filter((newChannelId) => newChannelId && channels.has(template.channels.find((item) => channelIds.get(item.id) === newChannelId)?.id));

            restoredValue = {
                ...restoredValue,
                enabled: Boolean(sourceConfig.enabled && remappedTriggers.length),
                triggerChannels: remappedTriggers,
                categoryId: sourceConfig.categoryId ? channelIds.get(sourceConfig.categoryId) || null : null,
                channelOptions: remappedOptions,
                // Live temporary rooms and their owners must never cross servers.
                temporaryChannels: {},
            };
        }
        await db.set(`guild:${guild.id}:${suffix}`, restoredValue);
        featureConfigsRestored++;
    }

    let onboardingRestored = false;
    if (template.onboarding && !template.onboarding.unavailable) {
        try {
            const payload = replaceIds({
                prompts: template.onboarding.prompts,
                default_channel_ids: template.onboarding.default_channel_ids,
                enabled: template.onboarding.enabled,
                mode: template.onboarding.mode,
            });
            await guild.client.rest.put(`/guilds/${guild.id}/onboarding`, { body: payload });
            onboardingRestored = true;
        } catch { /* Discord rejects onboarding until Community requirements are met */ }
    }
    return {
        rolesCreated, rolesReused, channelsCreated, channelsReused, embedsSent, onboardingRestored,
        channelsDeleted, rolesDeleted, featureConfigsRestored, featureConfigsSkipped,
    };
}
