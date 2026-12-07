import { createCanvas, loadImage } from '@napi-rs/canvas';

const WIDTH = 1200;
const HEIGHT = 400;

function drawCover(ctx, image, width, height) {
    const scale = Math.max(width / image.width, height / image.height);
    const sourceWidth = width / scale;
    const sourceHeight = height / scale;
    const sourceX = (image.width - sourceWidth) / 2;
    const sourceY = (image.height - sourceHeight) / 2;
    ctx.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, width, height);
}

function fitText(ctx, value, maxWidth, startingSize, weight = 700) {
    let size = startingSize;
    const text = String(value || '');
    while (size > 24) {
        ctx.font = `${weight} ${size}px Arial`;
        if (ctx.measureText(text).width <= maxWidth) break;
        size -= 2;
    }
    return size;
}

export async function generateWelcomeBanner(member, config = {}) {
    const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext('2d');

    // Use the configured welcome image as a background when provided.
    const backgroundUrl = config.welcomeImage || config.welcomeEmbed?.image?.url;
    let backgroundLoaded = false;
    if (backgroundUrl && /^https?:\/\//i.test(backgroundUrl)) {
        try {
            const background = await loadImage(backgroundUrl);
            drawCover(ctx, background, WIDTH, HEIGHT);
            backgroundLoaded = true;
        } catch {
            // A missing/blocked background should not prevent the welcome message.
        }
    }

    if (!backgroundLoaded) {
        const gradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
        gradient.addColorStop(0, '#101a35');
        gradient.addColorStop(0.55, '#273c70');
        gradient.addColorStop(1, '#512d68');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }

    // Darken the background so member details remain readable.
    const overlay = ctx.createLinearGradient(0, 0, WIDTH, 0);
    overlay.addColorStop(0, 'rgba(7, 12, 28, 0.78)');
    overlay.addColorStop(0.55, 'rgba(7, 12, 28, 0.55)');
    overlay.addColorStop(1, 'rgba(7, 12, 28, 0.28)');
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Decorative accent and avatar frame.
    ctx.fillStyle = '#8b7cff';
    ctx.fillRect(0, 0, 14, HEIGHT);
    ctx.beginPath();
    ctx.arc(210, 200, 124, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();

    const avatarUrl = member.user.displayAvatarURL({ extension: 'png', size: 256 });
    const avatar = await loadImage(avatarUrl);
    ctx.save();
    ctx.beginPath();
    ctx.arc(210, 200, 108, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(avatar, 102, 92, 216, 216);
    ctx.restore();

    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(210, 200, 112, 0, Math.PI * 2);
    ctx.stroke();

    const displayName = member.displayName || member.user.username;
    const serverName = member.guild.name;
    const memberCount = member.guild.memberCount;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#c8c1ff';
    ctx.font = '700 25px Arial';
    ctx.fillText('NEW MEMBER', 390, 112);

    ctx.fillStyle = '#ffffff';
    const nameSize = fitText(ctx, displayName, 735, 66, 700);
    ctx.font = `700 ${nameSize}px Arial`;
    ctx.fillText(displayName, 390, 205);

    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = '400 31px Arial';
    ctx.fillText('Welcome to', 392, 265);

    const serverSize = fitText(ctx, serverName, 650, 35, 700);
    ctx.font = `700 ${serverSize}px Arial`;
    ctx.fillText(serverName, 392, 313);

    ctx.fillStyle = 'rgba(255,255,255,0.76)';
    ctx.font = '600 21px Arial';
    ctx.fillText(`YOU ARE MEMBER #${memberCount}`, 392, 356);

    // Subtle highlight in the upper-right corner.
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.arc(1110, 45, 170, 0, Math.PI * 2);
    ctx.fill();

    return canvas.toBuffer('image/png');
}
