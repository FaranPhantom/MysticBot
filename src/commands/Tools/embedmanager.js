import {
    SlashCommandBuilder,
    PermissionFlagsBits,
    MessageFlags,
    EmbedBuilder,
} from 'discord.js';
import { loadTemplate } from '../../services/templateInstaller/templateLoader.js';
import { syncTemplateEmbeds } from '../../services/templateInstaller/embedManager.js';
import { logger } from '../../utils/logger.js';

export default {
    slashOnly: true,
    data: new SlashCommandBuilder()
        .setName('embedmanager')
        .setDescription('Manage automated template embeds')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('sync')
                .setDescription('Create missing template embeds and update existing ones'),
        ),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({
                content: 'This command can only be used inside a server.',
                flags: MessageFlags.Ephemeral,
            });
        }

        const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
            || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

        if (!canManage) {
            return interaction.reply({
                content: 'You need **Manage Server** permission to sync template embeds.',
                flags: MessageFlags.Ephemeral,
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
            const template = await loadTemplate('gaming');
            await interaction.guild.channels.fetch();
            const results = await syncTemplateEmbeds(interaction.guild, template);

            const embed = new EmbedBuilder()
                .setColor(0x5865F2)
                .setTitle('Automated Embed Manager')
                .setDescription(`Template: **${template.name}** · Version ${template.version}`)
                .addFields(
                    { name: 'Created', value: String(results.created), inline: true },
                    { name: 'Updated', value: String(results.updated), inline: true },
                    { name: 'Skipped', value: String(results.skipped), inline: true },
                )
                .setFooter({ text: 'Existing managed messages are updated instead of duplicated.' })
                .setTimestamp();

            if (results.failures.length) {
                embed.addFields({
                    name: 'Notes',
                    value: results.failures.slice(0, 5).join('\n').slice(0, 1000),
                });
            }

            await interaction.editReply({ embeds: [embed] });
            logger.info(`Embed manager sync completed for guild ${interaction.guildId}`, results);
        } catch (error) {
            logger.error(`Embed manager sync failed for guild ${interaction.guildId}:`, error);
            await interaction.editReply({
                content: `Embed sync failed: ${error.message}`,
                embeds: [],
            });
        }
    },
};
