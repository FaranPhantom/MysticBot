import { z } from 'zod';

const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const keySchema = z.string().regex(KEY_PATTERN, 'Use lowercase letters, numbers, underscores, or hyphens.');
const assetPathSchema = z.string().min(1).max(240).refine((value) => {
    if (value.includes('\\\\') || value.includes('\\0')) return false;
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
