import { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, EmbedBuilder } from 'discord.js';
import {
    saveServerTemplate, listServerTemplates, getServerTemplate, renameServerTemplate,
    updateServerTemplateDescription, deleteServerTemplate, applyServerTemplate,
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
                const result = await applyServerTemplate(interaction.guild, template);
                const embed = new EmbedBuilder().setColor(0x57F287).setTitle(`Applied ${template.name}`)
                    .setDescription('Template structure and supported MysticBot settings have been restored. Existing matching resources were reused; nothing was deleted.')
                    .addFields(
                        { name: 'Roles', value: `Created ${result.rolesCreated} · Reused ${result.rolesReused}`, inline: true },
                        { name: 'Channels', value: `Created ${result.channelsCreated} · Reused ${result.channelsReused}`, inline: true },
                        { name: 'Embeds posted', value: String(result.embedsSent), inline: true },
                        { name: 'Community onboarding', value: result.onboardingRestored ? 'Restored' : 'Not restored (check Community setup requirements/API access).' },
                    );
                return interaction.editReply({ embeds: [embed] });
            }
        } catch (error) {
            return interaction.editReply(`Template operation failed: ${error.message}`);
        }
    },
};
