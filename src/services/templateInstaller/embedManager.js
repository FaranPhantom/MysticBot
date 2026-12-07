import { EmbedBuilder, PermissionFlagsBits, ChannelType } from 'discord.js';

function buildTemplateEmbed(template, definition) {
    const embed = new EmbedBuilder()
        .setColor(Number.parseInt(definition.color.slice(1), 16));

    if (definition.title) embed.setTitle(definition.title);
    if (definition.description) embed.setDescription(definition.description);
    if (definition.author) embed.setAuthor({ name: definition.author });
    if (definition.thumbnailUrl) embed.setThumbnail(definition.thumbnailUrl);
    if (definition.imageUrl) embed.setImage(definition.imageUrl);
    if (definition.fields?.length) embed.addFields(definition.fields);

    const marker = `MysticBot template:${template.id}:${definition.key}`;
    embed.setFooter({
        text: definition.footer ? `${definition.footer} · ${marker}` : marker,
    });

    if (definition.timestamp) embed.setTimestamp();
    return embed;
}

function resolveTemplateChannels(guild, template) {
    const channelsByKey = {};

    for (const categoryDefinition of template.categories) {
        const category = guild.channels.cache.find(
            (channel) => channel.type === ChannelType.GuildCategory
                && channel.name === categoryDefinition.name,
        );
        if (!category) continue;

        for (const channelDefinition of categoryDefinition.channels) {
            const channel = guild.channels.cache.find(
                (candidate) => candidate.parentId === category.id
                    && candidate.name === channelDefinition.name
                    && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(candidate.type),
            );
            if (channel) channelsByKey[channelDefinition.key] = channel;
        }
    }

    return channelsByKey;
}

/**
 * Publish template embeds without creating duplicates. Messages are identified
 * by a stable marker in their footer and updated in place on subsequent syncs.
 */
export async function syncTemplateEmbeds(guild, template, suppliedChannels = null) {
    const channelsByKey = suppliedChannels || resolveTemplateChannels(guild, template);
    const botMember = guild.members.me || await guild.members.fetchMe();

    const result = {
        created: 0,
        updated: 0,
        skipped: 0,
        failures: [],
    };

    for (const definition of template.embeds || []) {
        const channel = channelsByKey[definition.channel];
        if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
            result.skipped += 1;
            result.failures.push(`${definition.key}: target channel "${definition.channel}" was not found.`);
            continue;
        }

        const permissions = channel.permissionsFor(botMember);
        if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory])) {
            result.skipped += 1;
            result.failures.push(`${definition.key}: missing View Channel, Send Messages, Embed Links, or Read Message History in #${channel.name}.`);
            continue;
        }

        try {
            const marker = `MysticBot template:${template.id}:${definition.key}`;
            const embed = buildTemplateEmbed(template, definition);
            const recentMessages = await channel.messages.fetch({ limit: 100 });
            const existing = recentMessages.find((message) =>
                message.author.id === guild.client.user.id
                && message.embeds.some((item) => item.footer?.text?.includes(marker)),
            );

            if (existing) {
                await existing.edit({ embeds: [embed] });
                result.updated += 1;
            } else {
                await channel.send({ embeds: [embed] });
                result.created += 1;
            }
        } catch (error) {
            result.skipped += 1;
            result.failures.push(`${definition.key}: ${error.message}`);
        }
    }

    return result;
}
