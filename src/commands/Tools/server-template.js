import { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { logger } from '../../utils/logger.js';
import {
    saveServerTemplate, listServerTemplates, getServerTemplate, renameServerTemplate,
    modifyServerTemplate, updateServerTemplateDescription, deleteServerTemplate, applyServerTemplate,
} from '../../services/serverTemplateManager.js';

const canManage = (interaction) => interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
const slug = (value) => String(value).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export default {
    slashOnly: true,
    data: new SlashCommandBuilder()
        .setName('template')
        .setDescription('Save, manage, and apply complete MysticBot server templates')
        .setDMPermission(false)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((s) => s.setName('save').setDescription('Capture this server as a reusable template')
            .addStringOption((o) => o.setName('name').setDescription('Template name').setRequired(true).setMaxLength(60))
            .addStringOption((o) => o.setName('description').setDescription('Optional description').setMaxLength(500)))
        .addSubcommand((s) => s.setName('list').setDescription('List your saved templates'))
        .addSubcommand((s) => s.setName('apply').setDescription('Apply one of your saved templates to this server')
            .addStringOption((o) => o.setName('name').setDescription('Saved template name').setRequired(true).setMaxLength(60)))
        .addSubcommand((s) => s.setName('rename').setDescription('Rename a saved template')
            .addStringOption((o) => o.setName('name').setDescription('Current template name').setRequired(true))
            .addStringOption((o) => o.setName('new_name').setDescription('New template name').setRequired(true).setMaxLength(60)))
        .addSubcommand((s) => s.setName('modify').setDescription('Change a saved template description')
            .addStringOption((o) => o.setName('name').setDescription('Template name').setRequired(true))
            .addStringOption((o) => o.setName('description').setDescription('New description').setRequired(true).setMaxLength(500)))
        .addSubcommand((s) => s.setName('delete').setDescription('Delete a saved template')
            .addStringOption((o) => o.setName('name').setDescription('Template name').setRequired(true))),

    async execute(interaction) {
        if (!interaction.inGuild()) return interaction.reply({ content: 'Use this command inside a server.', flags: MessageFlags.Ephemeral });
        if (!canManage(interaction)) return interaction.reply({ content: 'You need Manage Server permission.', flags: MessageFlags.Ephemeral });
        const action = interaction.options.getSubcommand();
        const ownerId = interaction.user.id;
        const id = action === 'save' ? null : slug(interaction.options.getString('name'));
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            if (action === 'save') {
                const template = await saveServerTemplate(interaction.guild, ownerId,
                    interaction.options.getString('name'), interaction.options.getString('description') || '');
                return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x57F287)
                    .setTitle('Server template saved')
                    .setDescription(`**${template.name}** is now in your personal MysticBot template library.`)
                    .addFields(
                        { name: 'Roles', value: String(template.roles.length), inline: true },
                        { name: 'Channels', value: String(template.channels.length), inline: true },
                        { name: 'Bot embeds', value: String(template.embeds.length), inline: true },
                        { name: 'Feature configs', value: String(template.botConfig.featureConfigs?.length || 0), inline: true },
                        { name: 'Onboarding', value: template.onboarding?.unavailable ? 'Could not read' : 'Captured', inline: true },
                    )
                    .setFooter({ text: 'Use /template apply in another server to restore it.' })] });
            }
            if (action === 'list') {
                const templates = await listServerTemplates(interaction.client, ownerId);
                if (!templates.length) return interaction.editReply('You have no saved templates yet. Run /template save first.');
                const embed = new EmbedBuilder().setColor(0x5865F2).setTitle('Your MysticBot templates')
                    .setDescription(templates.map((item) => `**${item.name}** — ${item.description || 'No description'}\nID: \`${item.id}\``).join('\n\n').slice(0, 4000));
                return interaction.editReply({ embeds: [embed] });
            }
            if (action === 'rename') {
                const result = await renameServerTemplate(interaction.client, ownerId, id, interaction.options.getString('new_name'));
                return interaction.editReply(`Renamed template to **${result.name}**.`);
            }
            if (action === 'modify') {
                const result = await updateServerTemplateDescription(interaction.client, ownerId, id, interaction.options.getString('description'));
                return interaction.editReply(`Updated the description for **${result.name}**.`);
            }
            if (action === 'delete') {
                await deleteServerTemplate(interaction.client, ownerId, id);
                return interaction.editReply(`Deleted template **${id}**.`);
            }
            if (action === 'apply') {
                const template = await getServerTemplate(interaction.client, ownerId, id);
                const confirmation = new EmbedBuilder().setColor(0xF1C40F)
                    .setTitle(`Apply template: ${template.name}?`)
                    .setDescription(
                        '**WARNING: THIS IS A CLEAN REPLACEMENT.** Clicking Apply will delete all regular channels and all non-managed roles in this server, then rebuild the saved template. This cannot be undone.'
                    )
                    .addFields(
                        { name: 'Roles to create', value: String(template.roles.length), inline: true },
                        { name: 'Channels to create', value: String(template.channels.length), inline: true },
                        { name: 'Saved embeds', value: String(template.embeds.length), inline: true },
                        { name: 'What is preserved', value: '@everyone, MysticBot and other Discord-managed/integration roles, server members, and server ownership.' },
                        { name: 'Before continuing', value: 'Move the MysticBot bot role above every normal role. The bot cannot move its own managed role. Make sure this server has no channels or roles you need to keep.' },
                        { name: 'MysticBot features', value: `The template includes ${template.botConfig.featureConfigs?.length || 0} additional feature configuration records, plus guild, welcome, leveling, and ticket-system setup. The ticket panel button is restored; ticket conversations and member activity records are excluded.` },
                        { name: 'Settings scope', value: 'Supported feature setup is cleared and restored. External bot settings, user data, active tickets, warnings, economy balances, birthdays, and application submissions are not copied.' },
                    );
                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`template-apply-confirm:${interaction.id}`).setLabel('Apply template').setStyle(ButtonStyle.Danger),
                    new ButtonBuilder().setCustomId(`template-apply-cancel:${interaction.id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
                );
                const prompt = await interaction.editReply({ embeds: [confirmation], components: [row] });
                try {
                    const click = await prompt.awaitMessageComponent({
                        filter: (component) => component.user.id === interaction.user.id
                            && component.customId.endsWith(interaction.id),
                        time: 60_000,
                    });
                    await click.deferUpdate();
                    if (click.customId.startsWith('template-apply-cancel:')) {
                        return interaction.editReply({ content: 'Template application cancelled.', embeds: [], components: [] });
                    }
                    const result = await applyServerTemplate(interaction.guild, template);
                    const embed = new EmbedBuilder().setColor(0x57F287).setTitle(`Applied ${template.name}`)
                        .setDescription('The clean replacement completed. Existing regular channels and non-managed roles were deleted, then the saved template was rebuilt.')
                        .addFields(
                            { name: 'Roles', value: `Deleted ${result.rolesDeleted} · Created ${result.rolesCreated}`, inline: true },
                            { name: 'Channels', value: `Deleted ${result.channelsDeleted} · Created ${result.channelsCreated}`, inline: true },
                            { name: 'Embeds posted', value: String(result.embedsSent), inline: true },
                            { name: 'Feature configs', value: `Restored ${result.featureConfigsRestored} · Skipped ${result.featureConfigsSkipped}`, inline: true },
                            { name: 'Community onboarding', value: result.onboardingRestored ? 'Restored' : 'Not restored (check Community setup requirements/API access).' },
                        );
                    return interaction.editReply({ embeds: [embed], components: [] });
                } catch (error) {
                    if (error.code === 'InteractionCollectorError') {
                        return interaction.editReply({ content: 'Confirmation expired. Run /template apply again when ready.', embeds: [], components: [] });
                    }
                    throw error;
                }
            }
        } catch (error) {
            logger.error('Template operation failed', {
                error,
                guildId: interaction.guildId,
                userId: interaction.user?.id,
                action,
            });
            const message = `Template operation failed: ${error.message}`;
            try {
                return await interaction.editReply(message);
            } catch (replyError) {
                logger.error('Could not edit the template interaction response', {
                    error: replyError,
                    guildId: interaction.guildId,
                    action,
                });
                if (interaction.deferred || interaction.replied) {
                    return interaction.followUp({ content: message, flags: MessageFlags.Ephemeral }).catch(() => null);
                }
                return null;
            }
        }
    },
};
