import {
    ChannelType,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';

const ROLE_DEFINITIONS = [
    { name: 'Owner', color: 0xE74C3C, permissions: [PermissionFlagsBits.Administrator] },
    { name: 'Admin', color: 0xE67E22, permissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers, PermissionFlagsBits.ModerateMembers] },
    { name: 'Moderator', color: 0x3498DB, permissions: [PermissionFlagsBits.ManageMessages, PermissionFlagsBits.KickMembers, PermissionFlagsBits.ModerateMembers] },
    { name: 'Support', color: 0x1ABC9C, permissions: [PermissionFlagsBits.ManageMessages] },
    { name: 'VIP', color: 0xF1C40F, permissions: [] },
    { name: 'Gamer', color: 0x9B59B6, permissions: [] },
    { name: 'Member', color: 0x2ECC71, permissions: [] },
];

const CATEGORY_DEFINITIONS = [
    { name: '📌 WELCOME', private: false, channels: [
        { name: 'welcome', topic: 'Welcome new members to the community.' },
        { name: 'rules', topic: 'Read the community rules before chatting.' },
        { name: 'announcements', topic: 'Official community announcements.' },
    ]},
    { name: '💬 COMMUNITY', private: false, channels: [
        { name: 'general', topic: 'Chat with the community.' },
        { name: 'introductions', topic: 'Introduce yourself to the community.' },
        { name: 'media', topic: 'Share screenshots, images and videos.' },
        { name: 'bot-commands', topic: 'Use bot commands here.' },
    ]},
    { name: '🎮 GAMING', private: false, channels: [
        { name: 'looking-for-group', topic: 'Find players and build a squad.' },
        { name: 'clips-and-highlights', topic: 'Share your best gaming moments.' },
        { name: 'game-discussion', topic: 'Discuss your favorite games.' },
    ]},
    { name: '🔊 VOICE', private: false, channels: [
        { name: 'Gaming Lounge', type: ChannelType.GuildVoice },
        { name: 'Squad 1', type: ChannelType.GuildVoice },
        { name: 'Squad 2', type: ChannelType.GuildVoice },
        { name: 'AFK', type: ChannelType.GuildVoice },
    ]},
    { name: '🎫 SUPPORT', private: false, channels: [
        { name: 'open-a-ticket', topic: 'Open a support ticket using the ticket command or panel.' },
        { name: 'support-info', topic: 'Find help and support information.' },
    ]},
    { name: '🛡️ STAFF', private: true, channels: [
        { name: 'staff-chat', topic: 'Private staff discussion.' },
        { name: 'mod-logs', topic: 'Moderation and server activity logs.' },
        { name: 'staff-voice', type: ChannelType.GuildVoice },
    ]},
];

const REQUIRED_BOT_PERMISSIONS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
];

export default {
    slashOnly: true,
    data: new SlashCommandBuilder()
        .setName('setup')
        .setDescription('Build a complete server layout with MysticBot')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand(subcommand =>
            subcommand.setName('gaming').setDescription('Create a gaming community server layout and roles'),
        ),

    async execute(interaction) {
        if (!interaction.inGuild() || !interaction.guild) {
            return interaction.reply({ content: 'This command can only be used inside a server.', ephemeral: true });
        }

        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) &&
            !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: 'You need Manage Server or Administrator permission to run this setup.', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const guild = interaction.guild;
        const botMember = guild.members.me || await guild.members.fetchMe();
        const missingPermissions = REQUIRED_BOT_PERMISSIONS.filter(permission => !botMember.permissions.has(permission));

        if (missingPermissions.length) {
            const names = missingPermissions.map(permission =>
                Object.entries(PermissionFlagsBits).find(([, value]) => value === permission)?.[0] || String(permission)
            );
            return interaction.editReply('I cannot build the server yet. Please grant me these permissions: **' + names.join(', ') + '**.');
        }

        const stats = { rolesCreated: 0, categoriesCreated: 0, channelsCreated: 0, skipped: 0 };
        const roles = new Map();

        try {
            await interaction.editReply('Preparing your gaming server...');

            // Reuse exact-name roles. Existing roles are never modified or deleted.
            for (const definition of ROLE_DEFINITIONS) {
                let role = guild.roles.cache.find(item => item.name.toLowerCase() === definition.name.toLowerCase());
                if (!role) {
                    role = await guild.roles.create({
                        name: definition.name,
                        color: definition.color,
                        permissions: definition.permissions,
                        reason: 'MysticBot one-click gaming server setup',
                    });
                    stats.rolesCreated += 1;
                } else {
                    stats.skipped += 1;
                }
                roles.set(definition.name, role);
            }

            const everyone = guild.roles.everyone;
            const staffRoles = ['Owner', 'Admin', 'Moderator', 'Support'].map(name => roles.get(name)).filter(Boolean);
            const memberRole = roles.get('Member');

            for (const categoryDefinition of CATEGORY_DEFINITIONS) {
                let category = guild.channels.cache.find(channel =>
                    channel.type === ChannelType.GuildCategory &&
                    channel.name.toLowerCase() === categoryDefinition.name.toLowerCase()
                );

                if (!category) {
                    const categoryOverwrites = categoryDefinition.private
                        ? [
                            { id: everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
                            ...staffRoles.map(role => ({ id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
                        ]
                        : [];
                    category = await guild.channels.create({
                        name: categoryDefinition.name,
                        type: ChannelType.GuildCategory,
                        permissionOverwrites: categoryOverwrites,
                        reason: 'MysticBot one-click gaming server setup',
                    });
                    stats.categoriesCreated += 1;
                } else {
                    stats.skipped += 1;
                }

                for (const channelDefinition of categoryDefinition.channels) {
                    const channelType = channelDefinition.type || ChannelType.GuildText;
                    const existing = guild.channels.cache.find(channel =>
                        channel.parentId === category.id &&
                        channel.type === channelType &&
                        channel.name.toLowerCase() === channelDefinition.name.toLowerCase()
                    );
                    if (existing) {
                        stats.skipped += 1;
                        continue;
                    }

                    let overwrites = [];
                    if (categoryDefinition.private) {
                        overwrites = [
                            { id: everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
                            ...staffRoles.map(role => ({
                                id: role.id,
                                allow: [
                                    PermissionFlagsBits.ViewChannel,
                                    PermissionFlagsBits.SendMessages,
                                    PermissionFlagsBits.ReadMessageHistory,
                                    ...(channelType === ChannelType.GuildVoice ? [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak] : []),
                                ],
                            })),
                        ];
                    } else if (memberRole) {
                        overwrites = [
                            { id: everyone.id, deny: [PermissionFlagsBits.SendMessages] },
                            {
                                id: memberRole.id,
                                allow: [
                                    PermissionFlagsBits.ViewChannel,
                                    PermissionFlagsBits.SendMessages,
                                    PermissionFlagsBits.ReadMessageHistory,
                                    ...(channelType === ChannelType.GuildVoice ? [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak] : []),
                                ],
                            },
                        ];
                    }

                    await guild.channels.create({
                        name: channelDefinition.name,
                        type: channelType,
                        parent: category.id,
                        ...(channelDefinition.topic && channelType === ChannelType.GuildText ? { topic: channelDefinition.topic } : {}),
                        permissionOverwrites: overwrites,
                        reason: 'MysticBot one-click gaming server setup',
                    });
                    stats.channelsCreated += 1;
                }
            }

            const roleReport = ROLE_DEFINITIONS.map(definition => {
                const role = roles.get(definition.name);
                return role ? '• <@&' + role.id + '> — ready' : null;
            }).filter(Boolean).join('\n');

            const report = [
                '## 🎮 Gaming server setup complete',
                'MysticBot created your starter server structure. Existing roles and channels were preserved.',
                '',
                '• Roles created: **' + stats.rolesCreated + '**',
                '• Categories created: **' + stats.categoriesCreated + '**',
                '• Channels created: **' + stats.channelsCreated + '**',
                '• Existing items reused / skipped: **' + stats.skipped + '**',
                '',
                '**Roles**',
                roleReport,
                '',
                'Next, we will connect the welcome, ticket, leveling, reaction-role and logging systems.',
            ].join('\n');

            await interaction.editReply({ content: report });
        } catch (error) {
            const explanation = error?.code === 50013
                ? 'Discord denied a permission. Check MysticBot has Manage Channels and Manage Roles, and that its highest role is above the roles it must manage.'
                : 'Setup stopped. Items already created were left in place; run /setup gaming again to continue.';
            await interaction.editReply(explanation + '\n\nDetails: ' + String(error?.message || error).slice(0, 700));
        }
    },
};
