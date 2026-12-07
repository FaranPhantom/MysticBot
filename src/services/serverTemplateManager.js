import { ChannelType, PermissionFlagsBits } from 'discord.js';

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
    if (!client.db?.get || !client.db?.set || !client.db?.list) throw new Error('MysticBot database is unavailable.');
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
async function captureBotEmbeds(guild) {
    const saved = [];
    for (const channel of guild.channels.cache.values()) {
        if (!channel.isTextBased() || !channel.messages?.fetch) continue;
        try {
            const messages = await channel.messages.fetch({ limit: 100 });
            for (const message of messages.values()) {
                if (message.author.id !== guild.client.user.id || !message.embeds.length) continue;
                saved.push({
                    channelId: channel.id,
                    embeds: message.embeds.map((embed) => embed.toJSON()),
                    components: message.components
                        .map((row) => row.toJSON())
                        .filter((row) => row.components.every((component) => component.type === 2 && component.style === 5)),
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
    const onboarding = await captureOnboarding(guild);
    const embeds = await captureBotEmbeds(guild);
    const snapshot = {
        schemaVersion: 1, id, name: String(name).trim(), description: String(description).slice(0, 500),
        ownerId, sourceGuild: { name: guild.name, id: guild.id },
        createdAt: existing?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
        roles, channels, botConfig: { guildConfig, welcome, leveling },
        onboarding, embeds,
        limitations: [
            'Member-specific channel permission overwrites are not portable and were omitted.',
            'External bot settings are not readable unless the external bot exposes an integration API.',
            'Messages other than bot-authored embeds, member data, and server ownership are not copied.',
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
    // Always refresh the bot member so recently granted role permissions are reflected.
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
    await guild.roles.fetch();
    await guild.channels.fetch();
    const roles = new Map();
    let rolesCreated = 0, rolesReused = 0, channelsCreated = 0, channelsReused = 0, embedsSent = 0;
    for (const definition of template.roles) {
        let role = guild.roles.cache.find((candidate) => candidate.name === definition.name && !candidate.managed);
        if (role) rolesReused++;
        else {
            role = await guild.roles.create({
                name: definition.name, color: definition.color, hoist: definition.hoist,
                mentionable: definition.mentionable, permissions: definition.permissions,
                reason: `Apply MysticBot template: ${template.name}`,
            });
            rolesCreated++;
        }
        await role.edit({ color: definition.color, hoist: definition.hoist, mentionable: definition.mentionable, permissions: definition.permissions });
        roles.set(definition.id, role);
    }
    const channels = new Map();
    const ordered = [...template.channels].sort((a, b) => {
        if (a.type === ChannelType.GuildCategory) return -1;
        if (b.type === ChannelType.GuildCategory) return 1;
        return 0;
    });
    for (const definition of ordered) {
        let channel = guild.channels.cache.find((candidate) =>
            candidate.name === definition.name && candidate.type === definition.type
            && (definition.type === ChannelType.GuildCategory || candidate.parentId === channels.get(definition.parentId)?.id),
        );
        const overwrites = definition.permissionOverwrites.map((entry) => {
            const role = entry.role === '@everyone' ? guild.roles.everyone : [...roles.values()].find((item) => item.name === entry.role);
            return role ? { id: role.id, allow: entry.allow, deny: entry.deny } : null;
        }).filter(Boolean);
        const options = {
            name: definition.name, type: definition.type, topic: definition.topic || undefined,
            nsfw: definition.nsfw, rateLimitPerUser: definition.rateLimitPerUser,
            permissionOverwrites: overwrites,
            reason: `Apply MysticBot template: ${template.name}`,
        };
        if (definition.type === ChannelType.GuildCategory) delete options.topic;
        if (definition.bitrate) options.bitrate = definition.bitrate;
        if (definition.userLimit) options.userLimit = definition.userLimit;
        if (definition.rtcRegion) options.rtcRegion = definition.rtcRegion;
        if (definition.defaultAutoArchiveDuration) options.defaultAutoArchiveDuration = definition.defaultAutoArchiveDuration;
        if (definition.defaultThreadRateLimitPerUser) options.defaultThreadRateLimitPerUser = definition.defaultThreadRateLimitPerUser;
        if (channel) {
            channelsReused++;
            if (definition.type !== ChannelType.GuildCategory) {
                const { type: _type, ...editOptions } = options;
                await channel.edit({ ...editOptions, parent: channels.get(definition.parentId)?.id || null });
            }
            else await channel.permissionOverwrites.set(overwrites);
        } else {
            channel = await guild.channels.create({
                ...options,
                ...(definition.type === ChannelType.GuildCategory ? {} : { parent: channels.get(definition.parentId)?.id || null }),
            });
            channelsCreated++;
        }
        channels.set(definition.id, channel);
    }
    const { roleIds, channelIds } = buildIdMaps(template, guild, roles, channels);
    const replaceIds = (value) => {
        if (typeof value === 'string') return channelIds.get(value) || roleIds.get(value) || value;
        if (Array.isArray(value)) return value.map(replaceIds);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceIds(item)]));
        return value;
    };
    const db = getDb(guild.client);
    if (template.botConfig.guildConfig) await db.set(`guild:${guild.id}:config`, replaceIds(template.botConfig.guildConfig));
    if (template.botConfig.welcome) await db.set(`guild:${guild.id}:welcome`, replaceIds(template.botConfig.welcome));
    if (template.botConfig.leveling) await db.set(`guild:${guild.id}:leveling:config`, replaceIds(template.botConfig.leveling));
    const channelByOldId = new Map(template.channels.map((item) => [item.id, channels.get(item.id)]));
    for (const saved of template.embeds || []) {
        const target = channelByOldId.get(saved.channelId);
        if (!target?.isTextBased()) continue;
        await target.send({ embeds: saved.embeds, components: saved.components });
        embedsSent++;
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
    return { rolesCreated, rolesReused, channelsCreated, channelsReused, embedsSent, onboardingRestored };
}
