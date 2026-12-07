import {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
    OverwriteType,
    EmbedBuilder,
    MessageFlags,
} from 'discord.js';
import { patchGuildConfig } from '../../services/config/guildConfig.js';
import { saveLevelingConfig } from '../../services/leveling/leveling.js';
import { loadTemplate } from '../../services/templateInstaller/templateLoader.js';
import { syncTemplateEmbeds } from '../../services/templateInstaller/embedManager.js';
import { logger } from '../../utils/logger.js';

const REQUIRED_BOT_PERMISSIONS = [
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
];

const CHANNEL_TYPES = {
    text: ChannelType.GuildText,
    voice: ChannelType.GuildVoice,
    announcement: ChannelType.GuildAnnouncement,
    forum: ChannelType.GuildForum,
};

const SETUP_REASON = 'MysticBot template installer';

function permissionBits(names, label) {
    return names.map((name) => {
        const permission = PermissionFlagsBits[name];
        if (permission === undefined) {
            throw new Error(`Template ${label} contains unknown Discord permission "${name}".`);
        }
        return permission;
    });
}

function makeCategoryOverwrites(guild, roles, visibility) {
    const everyone = {
        id: guild.roles.everyone.id,
        type: OverwriteType.Role,
        allow: visibility === 'public' ? [PermissionFlagsBits.ViewChannel] : [],
        deny: visibility === 'public' ? [] : [PermissionFlagsBits.ViewChannel],
    };

    if (visibility === 'public') return [everyone];

    const allowedRoleKeys = visibility === 'private'
        ? ['owner', 'admin']
        : ['owner', 'admin', 'moderator', 'support'];

    return [
        everyone,
        ...allowedRoleKeys
            .filter((key) => roles[key])
            .map((key) => ({
                id: roles[key].id,
                type: OverwriteType.Role,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                ],
                deny: [],
            })),
    ];
}

function makeReadOnlyOverwrites(guild, roles, categoryVisibility) {
    const base = makeCategoryOverwrites(guild, roles, categoryVisibility);
    const everyone = base.find((entry) => entry.id === guild.roles.everyone.id);
    everyone.allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
    everyone.deny = [PermissionFlagsBits.SendMessages];

    const writableStaffKeys = categoryVisibility === 'private'
        ? ['owner', 'admin']
        : ['owner', 'admin', 'moderator', 'support'];

    for (const key of writableStaffKeys) {
        if (!roles[key]) continue;
        let overwrite = base.find((entry) => entry.id === roles[key].id);
        if (!overwrite) {
            overwrite = {
                id: roles[key].id,
                type: OverwriteType.Role,
                allow: [],
                deny: [],
            };
            base.push(overwrite);
        }
        if (!overwrite.allow.includes(PermissionFlagsBits.SendMessages)) {
            overwrite.allow.push(PermissionFlagsBits.SendMessages);
        }
    }

    const botMember = guild.members.me;
    if (botMember) {
        base.push({
            id: botMember.id,
            type: OverwriteType.Member,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.EmbedLinks,
                PermissionFlagsBits.ReadMessageHistory,
            ],
            deny: [],
        });
    }

    return base;
}

async function ensureRole(guild, definition, counts) {
    const existing = guild.roles.cache.find((role) => role.name === definition.name);
    if (existing) {
        counts.rolesReused += 1;
        return existing;
    }

    const permissions = permissionBits(definition.permissions, `role "${definition.key}"`);
    const role = await guild.roles.create({
        name: definition.name,
        color: definition.color ? Number.parseInt(definition.color.slice(1), 16) : undefined,
        permissions,
        hoist: definition.hoist,
        mentionable: definition.mentionable,
        reason: SETUP_REASON,
    });
    counts.rolesCreated += 1;
    return role;
}

async function ensureCategory(guild, definition, overwrites, counts) {
    const existing = guild.channels.cache.find(
        (channel) => channel.type === ChannelType.GuildCategory && channel.name === definition.name,
    );

    if (existing) {
        counts.categoriesReused += 1;
        await existing.permissionOverwrites.set(overwrites, SETUP_REASON);
        return existing;
    }

    const category = await guild.channels.create({
        name: definition.name,
        type: ChannelType.GuildCategory,
        permissionOverwrites: overwrites,
        reason: SETUP_REASON,
    });
    counts.categoriesCreated += 1;
    return category;
}

async function ensureChannel(guild, category, definition, categoryVisibility, roles, counts) {
    const type = CHANNEL_TYPES[definition.type];
    if (type === undefined) {
        throw new Error(`Channel "${definition.key}" uses unsupported type "${definition.type}".`);
    }

    const existing = guild.channels.cache.find(
        (channel) => channel.parentId === category.id
            && channel.name === definition.name
            && channel.type === type,
    );

    const options = {
        topic: definition.topic,
        reason: SETUP_REASON,
    };

    if (definition.readOnly) {
        options.permissionOverwrites = makeReadOnlyOverwrites(guild, roles, categoryVisibility);
    }

    if (existing) {
        counts.channelsReused += 1;
        if (definition.type === 'text' || definition.type === 'announcement' || definition.type === 'forum') {
            await existing.edit({ topic: definition.topic, ...(definition.readOnly ? { permissionOverwrites: options.permissionOverwrites } : {}) });
        } else if (definition.readOnly) {
            await existing.permissionOverwrites.set(options.permissionOverwrites, SETUP_REASON);
        }
        return existing;
    }

    const channel = await guild.channels.create({
        ...options,
        name: definition.name,
        type,
        parent: category.id,
        ...(definition.readOnly ? {} : {}),
    });
    counts.channelsCreated += 1;
    return channel;
}

async function runTemplateSetup(interaction, templateId) {
    const { guild, client } = interaction;
    const template = await loadTemplate(templateId);
    const counts = {
        rolesCreated: 0,
        rolesReused: 0,
        categoriesCreated: 0,
        categoriesReused: 0,
        channelsCreated: 0,
        channelsReused: 0,
    };

    await guild.roles.fetch();
    await guild.channels.fetch();

    const botMember = guild.members.me || await guild.members.fetch(client.user.id);
    const missing = REQUIRED_BOT_PERMISSIONS.filter((permission) => !botMember.permissions.has(permission));
    if (missing.length) {
        const names = missing.map((permission) =>
            Object.entries(PermissionFlagsBits).find(([, value]) => value === permission)?.[0] || String(permission),
        );
        throw new Error(`I need these server permissions before setup: ${names.join(', ')}. Re-invite me with Manage Channels and Manage Roles enabled.`);
    }

    const roles = {};
    for (const definition of template.roles) {
        roles[definition.key] = await ensureRole(guild, definition, counts);
    }

    for (const requiredKey of ['member', 'moderator', 'admin']) {
        if (!roles[requiredKey]) {
            throw new Error(`The "${template.id}" template must define a "${requiredKey}" role for MysticBot's core configuration.`);
        }
    }

    const channelsByKey = {};
    for (const categoryDefinition of template.categories) {
        const overwrites = makeCategoryOverwrites(guild, roles, categoryDefinition.visibility);
        const category = await ensureCategory(guild, categoryDefinition, overwrites, counts);

        for (const channelDefinition of categoryDefinition.channels) {
            channelsByKey[channelDefinition.key] = await ensureChannel(
                guild,
                category,
                channelDefinition,
                categoryDefinition.visibility,
                roles,
                counts,
            );
        }
    }

    const modLogChannel = channelsByKey['mod-logs'];
    const generalChannel = channelsByKey.general;
    if (!modLogChannel || !generalChannel) {
        throw new Error(`The "${template.id}" template must include channels with keys "mod-logs" and "general".`);
    }

    await patchGuildConfig(client, guild.id, {
        autoRole: roles.member.id,
        modRole: roles.moderator.id,
        adminRole: roles.admin.id,
        logChannelId: modLogChannel.id,
        logging: {
            enabled: true,
            channels: { audit: modLogChannel.id },
            enabledEvents: {},
        },
    });

    await saveLevelingConfig(client, guild.id, {
        configured: true,
        enabled: true,
        xpRange: { min: 15, max: 25 },
        xpCooldown: 60,
        levelUpMessage: '{user} has reached level {level}! 🎉',
        levelUpChannel: generalChannel.id,
        announceLevelUp: true,
    });

    const embedResults = await syncTemplateEmbeds(guild, template, channelsByKey);

    return { template, counts, embedResults };
}

export default {
    data: new SlashCommandBuilder()
        .setName('setup')
        .setDescription('Build a ready-to-use Discord server')
        .setDMPermission(false)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('gaming')
                .setDescription('Install the Gaming Community template and configure core features'),
        ),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: 'This command can only be used inside a server.', flags: MessageFlags.Ephemeral });
        }

        const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
            || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
        if (!canManage) {
            return interaction.reply({ content: 'You need **Manage Server** permission to run this setup.', flags: MessageFlags.Ephemeral });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
            const { template, counts, embedResults } = await runTemplateSetup(interaction, 'gaming');
            const embed = new EmbedBuilder()
                .setColor(0x2ECC71)
                .setTitle(`🎮 ${template.name} setup completed`)
                .setDescription(`MysticBot installed template version ${template.version}. Existing matching roles, categories, and channels were reused; no server resources were deleted.`)
                .addFields(
                    { name: 'Roles', value: `Created: **${counts.rolesCreated}** · Reused: **${counts.rolesReused}**`, inline: true },
                    { name: 'Categories', value: `Created: **${counts.categoriesCreated}** · Reused: **${counts.categoriesReused}**`, inline: true },
                    { name: 'Channels', value: `Created: **${counts.channelsCreated}** · Reused: **${counts.channelsReused}**`, inline: true },
                    { name: 'Embeds', value: `Created: **${embedResults.created}** · Updated: **${embedResults.updated}** · Skipped: **${embedResults.skipped}**`, inline: true },
                    { name: 'Configured', value: 'Auto-role target, moderation role mapping, audit logging, leveling, and template embeds.' },
                    ...(embedResults.failures.length ? [{ name: 'Embed notes', value: embedResults.failures.slice(0, 5).join('\\n').slice(0, 1000) }] : []),
                    { name: 'Not included yet', value: 'Interactive onboarding questions, role buttons, ticket actions, and automatic banner uploads are separate upcoming modules.' },
                )
                .setFooter({ text: 'MysticBot · Template installer' })
                .setTimestamp();

            await interaction.editReply({ embeds: [embed] });
            logger.info(`Template "${template.id}" setup completed for guild ${interaction.guildId} by ${interaction.user.id}`, counts);
        } catch (error) {
            logger.error(`Template setup failed for guild ${interaction.guildId}:`, error);
            await interaction.editReply({
                content: `Setup stopped: ${error.message}\n\nYou can run `/setup gaming` again after fixing the issue. Existing matching resources will be reused.`,
                embeds: [],
            });
        }
    },
};
