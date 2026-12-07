import { z } from 'zod';

const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const keySchema = z.string().regex(KEY_PATTERN, 'Use lowercase letters, numbers, underscores, or hyphens.');
const assetPathSchema = z.string().min(1).max(240).refine((value) => {
    if (value.includes('\\') || value.includes('\0')) return false;
    if (value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return false;
    const segments = value.split('/');
    return segments.every((segment) => segment && segment !== '.' && segment !== '..');
}, 'Asset paths must be relative paths inside the template folder.');

const roleSchema = z.object({
    key: keySchema,
    name: z.string().trim().min(1).max(100),
    color: z.string().regex(HEX_COLOR_PATTERN, 'Use a six-digit hex color such as #5865F2.').optional(),
    permissions: z.array(z.string().min(1).max(64)).default([]),
    hoist: z.boolean().default(false),
    mentionable: z.boolean().default(false),
}).strict();

const channelSchema = z.object({
    key: keySchema,
    name: z.string().trim().min(1).max(100),
    type: z.enum(['text', 'voice', 'announcement', 'forum']),
    topic: z.string().max(1024).optional(),
    readOnly: z.boolean().default(false),
}).strict();

const httpUrlSchema = z.string().url().refine((value) => {
    try {
        return ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
        return false;
    }
}, 'Use a valid HTTP or HTTPS URL.');

const embedFieldSchema = z.object({
    name: z.string().trim().min(1).max(256),
    value: z.string().trim().min(1).max(1024),
    inline: z.boolean().default(false),
}).strict();

const embedSchema = z.object({
    key: keySchema,
    channel: keySchema,
    title: z.string().trim().max(256).optional(),
    description: z.string().max(4096).optional(),
    color: z.string().regex(HEX_COLOR_PATTERN).default('#5865F2'),
    author: z.string().trim().max(256).optional(),
    footer: z.string().trim().max(2048).optional(),
    thumbnailUrl: httpUrlSchema.optional(),
    imageUrl: httpUrlSchema.optional(),
    fields: z.array(embedFieldSchema).max(25).default([]),
    timestamp: z.boolean().default(false),
}).strict().refine((embed) => Boolean(embed.title || embed.description || embed.fields.length), {
    message: 'An embed needs a title, description, or at least one field.',
});

const categorySchema = z.object({
    key: keySchema,
    name: z.string().trim().min(1).max(100),
    visibility: z.enum(['public', 'staff', 'private']).default('public'),
    channels: z.array(channelSchema).min(1),
}).strict();

export const templateDefinitionSchema = z.object({
    id: keySchema,
    name: z.string().trim().min(1).max(100),
    version: z.string().trim().min(1).max(32),
    description: z.string().trim().max(500).default(''),
    roles: z.array(roleSchema),
    categories: z.array(categorySchema).min(1),
    embeds: z.array(embedSchema).default([]),
    assets: z.record(z.string().regex(KEY_PATTERN), assetPathSchema).default({}),
}).strict().superRefine((template, context) => {
    const checkUnique = (items, getKey, label, path) => {
        const seen = new Set();
        items.forEach((item, index) => {
            const key = getKey(item);
            if (seen.has(key)) {
                context.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: [...path, index],
                    message: `Duplicate ${label}: ${key}`,
                });
            }
            seen.add(key);
        });
    };

    checkUnique(template.roles, (role) => role.key, 'role key', ['roles']);
    checkUnique(template.categories, (category) => category.key, 'category key', ['categories']);
    checkUnique(template.embeds, (embed) => embed.key, 'embed key', ['embeds']);

    const channelKeys = new Set(template.categories.flatMap((category) => category.channels.map((channel) => channel.key)));
    template.embeds.forEach((embed, index) => {
        if (!channelKeys.has(embed.channel)) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['embeds', index, 'channel'],
                message: `Embed references unknown channel key: ${embed.channel}`,
            });
        }
    });

    const allChannels = template.categories.flatMap((category) => category.channels);
    checkUnique(allChannels, (channel) => channel.key, 'channel key', ['categories']);
});

export function parseTemplateDefinition(input, source = 'template') {
    const result = templateDefinitionSchema.safeParse(input);
    if (result.success) return result.data;

    const details = result.error.issues
        .map((issue) => `${issue.path.join('.') || 'template'}: ${issue.message}`)
        .join('; ');

    throw new Error(`Invalid ${source}: ${details}`);
}
