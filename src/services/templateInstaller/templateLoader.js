import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTemplateDefinition } from './templateSchema.js';

const TEMPLATE_ROOT = fileURLToPath(new URL('./templates/', import.meta.url));
const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export class TemplateNotFoundError extends Error {
    constructor(templateId) {
        super(`Template "${templateId}" was not found.`);
        this.name = 'TemplateNotFoundError';
    }
}

export class TemplateAssetError extends Error {
    constructor(templateId, assetKey, message, options = {}) {
        super(`Template "${templateId}" asset "${assetKey}": ${message}`, options);
        this.name = 'TemplateAssetError';
    }
}

function assertTemplateId(templateId) {
    if (typeof templateId !== 'string' || !TEMPLATE_ID_PATTERN.test(templateId)) {
        throw new TypeError('Template ID must contain only lowercase letters, numbers, underscores, or hyphens.');
    }
}

function getTemplateDirectory(templateId) {
    assertTemplateId(templateId);
    const directory = path.resolve(TEMPLATE_ROOT, templateId);
    const relative = path.relative(TEMPLATE_ROOT, directory);

    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new TypeError('Invalid template directory.');
    }

    return directory;
}

function resolveAssetPath(templateDirectory, relativeAssetPath) {
    const segments = relativeAssetPath.split('/');
    if (
        path.isAbsolute(relativeAssetPath)
        || /^[a-zA-Z]:/.test(relativeAssetPath)
        || relativeAssetPath.includes('\\\\')
        || segments.some((segment) => !segment || segment === '.' || segment === '..')
    ) {
        throw new TypeError('Asset path must be a safe relative path inside its template folder.');
    }

    const absolutePath = path.resolve(templateDirectory, ...segments);
    const relative = path.relative(templateDirectory, absolutePath);

    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new TypeError('Asset path resolves outside its template folder.');
    }

    return absolutePath;
}

/**
 * Return the available, validated templates in stable alphabetical order.
 * A malformed template fails loudly instead of silently being offered to customers.
 */
export async function listTemplates() {
    const entries = await fs.readdir(TEMPLATE_ROOT, { withFileTypes: true });
    const directories = entries
        .filter((entry) => entry.isDirectory() && TEMPLATE_ID_PATTERN.test(entry.name))
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right));

    const templates = [];
    for (const templateId of directories) {
        const template = await loadTemplate(templateId);
        templates.push({
            id: template.id,
            name: template.name,
            version: template.version,
            description: template.description,
        });
    }

    return templates;
}

/**
 * Load and validate one JSON template. The returned object is safe to pass to
 * installer services; this function does not make any changes to a Discord guild.
 */
export async function loadTemplate(templateId) {
    const templateDirectory = getTemplateDirectory(templateId);
    const manifestPath = path.join(templateDirectory, 'template.json');

    let raw;
    try {
        raw = await fs.readFile(manifestPath, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') throw new TemplateNotFoundError(templateId);
        throw error;
    }

    let parsedJson;
    try {
        parsedJson = JSON.parse(raw);
    } catch (error) {
        throw new Error(`Template "${templateId}" has invalid JSON: ${error.message}`, { cause: error });
    }

    const template = parseTemplateDefinition(parsedJson, `template "${templateId}"`);
    if (template.id !== templateId) {
        throw new Error(`Template folder "${templateId}" does not match manifest ID "${template.id}".`);
    }

    return template;
}

/**
 * Resolve a named asset from the template manifest. The returned path is intended
 * for internal installer use; use readTemplateAsset when the file must be read.
 */
export async function getTemplateAssetPath(templateId, assetKey) {
    const template = await loadTemplate(templateId);
    const relativeAssetPath = template.assets[assetKey];

    if (!relativeAssetPath) {
        throw new TemplateAssetError(templateId, assetKey, 'No such asset is declared in template.json.');
    }

    return resolveAssetPath(getTemplateDirectory(templateId), relativeAssetPath);
}

/**
 * Read an asset as a Buffer and reject symlinks that point outside the template.
 */
export async function readTemplateAsset(templateId, assetKey) {
    const assetPath = await getTemplateAssetPath(templateId, assetKey);
    const templateDirectory = await fs.realpath(getTemplateDirectory(templateId));

    let realAssetPath;
    try {
        realAssetPath = await fs.realpath(assetPath);
    } catch (error) {
        throw new TemplateAssetError(templateId, assetKey, 'The declared file does not exist or cannot be accessed.', { cause: error });
    }

    const relative = path.relative(templateDirectory, realAssetPath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new TemplateAssetError(templateId, assetKey, 'The asset resolves outside its template folder.');
    }

    const stats = await fs.stat(realAssetPath);
    if (!stats.isFile()) {
        throw new TemplateAssetError(templateId, assetKey, 'The asset path is not a file.');
    }

    return fs.readFile(realAssetPath);
}

export function getTemplateRoot() {
    return TEMPLATE_ROOT;
}
