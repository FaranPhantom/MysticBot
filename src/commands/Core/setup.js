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
import { logger } from '../../utils/logger.js';

const ROLE_DEFINITIONS = [
    { key: 'owner', name: 'Server Owner', color: 0xE74C3C, permissions: ['ManageGuild', 'ManageChannels', 'ManageRoles', 'ViewAuditLog', 'ManageMessages', 'KickMembers', 'BanMembers', 'ModerateMembers'] },
    { key: 'admin', name: 'Admin', color: 0xE67E22, permissions: ['ManageGuild', 'ManageChannels', 'ManageRoles', 'ViewAuditLog', 'ManageMessages', 'KickMembers', 'BanMembers', 'ModerateMembers'] },
    { key: 'moderator', name: 'Moderator', color: 0x3498DB, permissions: ['ViewAuditLog', 'ManageMessages', 'KickMembers', 'BanMembers', 'ModerateMembers'] },
    { key: 'support', name: 'Support', color: 0x9B59B6, permissions: ['ManageMessages'] },
    { key: 'vip', name: 'VIP', color: 0xF1C40F, permissions: [] },
    { key: 'gamer', name: 'Gamer', color: 0x2ECC71, permissions: [] },
    { key: 'member', name: 'Member', color: 0x95A5A6, permissions: [] },
];

const REQUIRED_BOT_PERMISSIONS = [
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
];

function makeOverwrites(guild, roles, visibility = 'public') {
    const everyone = {
        id: guild.roles.everyone.id,
        type: OverwriteType.Role,
        allow: visibility === 'staff' ? [] : [PermissionFlagsBits.ViewChannel],
        deny: visibility === 'staff' ? [PermissionFlagsBits.ViewChannel] : [],
    };

    if (visibility !== 'staff') {
        return [everyone];
    }

    const staffRoleKeys = visibility === 'staff'
        ? ['owner', 'admin', 'moderator', 'support']
        : [];
    return [
        everyone,
        ...staffRoleKeys
            .filter((key) => roles[key])
            .map((key) => ({
                id: roles[key].id,
                type: OverwriteType.Role,
                allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
                deny: [],
            })),
    ];
}

async function ensureRole(guild, definition, counts) {
    const existing = guild.roles.cache.find((role) => role.name === definition.name);
    if (existing) {
        counts.rolesReused += 1;
        return existing;
    }

    const role = await guild.roles.create({
        name: definition.name,
        color: definition.color,
        permissions: definition.permissions,
        hoist: ['owner', 'admin', 'moderator'].includes(definition.key),
        mentionable: false,
        reason: 'MysticBot one-click gaming server setup',
    });
    counts.rolesCreated += 1;
    return role;
}

async function ensureCategory(guild, name, overwrites, counts) {
    const existing = guild.channels.cache.find(
        (channel) => channel.type === ChannelType.GuildCategory && channel.name === name,
    );
    if (existing) {
        counts.categoriesReused += 1;
        return existing;
    }

    const category = await guild.channels.create({
        name,
        type: ChannelType.GuildCategory,
        permissionOverwrites: overwrites,
        reason: 'MysticBot one-click gaming server setup',
    });
    counts.categoriesCreated += 1;
    return category;
}

async function ensureChannel(guild, category, definition, overwrites, counts) {
    const existing = guild.channels.cache.find(
        (channel) => channel.parentId === category.id
            && channel.name === definition.name
            && channel.type === definition.type,
    );
    if (existing) {
        counts.channelsReused += 1;
        return existing;
    }

    const channel = await guild.channels.create({
        name: definition.name,
        type: definition.type,
        parent: category.id,
        permissionOverwrites: overwrites,
        topic: definition.topic,
        reason: 'MysticBot one-click gaming server setup',
    });
    counts.channelsCreated += 1;
    return channel;
}

async function runGamingSetup(interaction) {
    const { guild, client } = interaction;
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
        const names = missing.map((permission) => Object.entries(PermissionFlagsBits).find(([, value]) => value === permission)?.[0] || String(permission));
        throw new Error(`I need these server permissions before setup: ${names.join(', ')}. Re-invite me with Manage Channels and Manage Roles enabled.`);
    }

    const roles = {};
    for (const definition of ROLE_DEFINITIONS) {
        roles[definition.key] = await ensureRole(guild, definition, counts);
    }

    const publicOverwrites = makeOverwrites(guild, roles, 'public');
    const staffOverwrites = makeOverwrites(guild, roles, 'staff');

    const layout = [
        {
            name: '📌 START HERE',
            visibility: 'public',
            channels: [
                { name: 'rules', type: ChannelType.GuildText, topic: 'Read the community rules before chatting.' , readOnly: true },
                { name: 'announcements', type: ChannelType.GuildText, topic: 'Official server announcements.', readOnly: true },
                { name: 'welcome', type: ChannelType.GuildText, topic: 'New member welcomes and introductions.' },
            ],
        },
        {
            name: '💬 COMMUNITY',
            visibility: 'public',
            channels: [
                { name: 'general', type: ChannelType.GuildText, topic: 'General community conversation.' },
                { name: 'introductions', type: ChannelType.GuildText, topic: 'Introduce yourself to the community.' },
                { name: 'media', type: ChannelType.GuildText, topic: 'Share screenshots, images, and videos.' },
                { name: 'bot-commands', type: ChannelType.GuildText, topic: 'Use bot commands here.' },
            ],
        },
        {
            name: '🎮 GAMING',
            visibility: 'public',
            channels: [
                { name: 'gaming-chat', type: ChannelType.GuildText, topic: 'Talk about games and gaming news.' },
                { name: 'looking-for-group', type: ChannelType.GuildText, topic: 'Find teammates and organize sessions.' },
                { name: 'clips-and-highlights', type: ChannelType.GuildText, topic: 'Share your best gaming moments.' },
            ],
        },
        {
            name: '🔊 VOICE',
            visibility: 'public',
            channels: [
                { name: 'General Voice', type: ChannelType.GuildVoice },
                { name: 'Gaming Squad', type: ChannelType.GuildVoice },
            ],
        },
        {
            name: '🎫 SUPPORT',
            visibility: 'public',
            channels: [
                { name: 'open-a-ticket', type: ChannelType.GuildText, topic: 'Support area. Ticket panel automation will be configured in the next setup module.' },
            ],
        },
        {
            name: '🛡️ STAFF',
            visibility: 'staff',
            channels: [
                { name: 'staff-chat', type: ChannelType.GuildText, topic: 'Private staff coordination.' },
                { name: 'mod-logs', type: ChannelType.GuildText, topic: 'Private moderation and audit logs.' },
            ],
        },
    ];

    const createdChannels = {};
    for (const section of layout) {
        const overwrites = section.visibility === 'staff' ? staffOverwrites : publicOverwrites;
        const category = await ensureCategory(guild, section.name, overwrites, counts);

        for (const definition of section.channels) {
            let channelOverwrites = overwrites;
            if (definition.readOnly) {
                channelOverwrites = [
                    ...overwrites.filter((entry) => entry.id !== guild.roles.everyone.id),
                    {
                        id: guild.roles.everyone.id,
                        type: OverwriteType.Role,
                        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
                        deny: [PermissionFlagsBits.SendMessages],
                    },
                ];
            }
            const channel = await ensureChannel(guild, category, definition, channelOverwrites, counts);
            createdChannels[definition.name] = channel;
        }
    }

    const modLogChannel = createdChannels['mod-logs'];
    const generalChannel = createdChannels.general;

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

    return { counts, roles, createdChannels };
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
                .setDescription('Create a complete gaming community server layout and configure core features'),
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
            const { counts } = await runGamingSetup(interaction);
            const embed = new EmbedBuilder()
                .setColor(0x2ECC71)
                .setTitle('🎮 Gaming server setup completed')
                .setDescription('MysticBot created or reused the server structure and configured core community features. Existing channels and roles were not deleted.')
                .addFields(
                    { name: 'Roles', value: `Created: **${counts.rolesCreated}** · Reused: **${counts.rolesReused}**`, inline: true },
                    { name: 'Categories', value: `Created: **${counts.categoriesCreated}** · Reused: **${counts.categoriesReused}**`, inline: true },
                    { name: 'Channels', value: `Created: **${counts.channelsCreated}** · Reused: **${counts.channelsReused}**`, inline: true },
                    { name: 'Configured', value: 'Auto-role target, moderation role mapping, audit logging, and leveling.' },
                    { name: 'Next', value: 'Ticket panel, welcome message, and reaction-role panel automation are the next setup modules.' },
                )
                .setFooter({ text: 'MysticBot · One-click setup' })
                .setTimestamp();

            await interaction.editReply({ embeds: [embed] });
            logger.info(`Gaming server setup completed for guild ${interaction.guildId} by ${interaction.user.id}`, counts);
        } catch (error) {
            logger.error(`Gaming server setup failed for guild ${interaction.guildId}:`, error);
            await interaction.editReply({
                content: `Setup stopped: ${error.message}\n\nYou can safely run `/setup gaming` again; existing matching resources will be reused.`,
                embeds: [],
            });
        }
    },
};
