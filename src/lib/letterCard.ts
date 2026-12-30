import type { Conversation, Language } from './store';

export interface LetterExportOptions {
  brand: string;
  locale: Language;
  dark: boolean;
  dateLabel: string;
  userLabel: string;
  replyLabel: string;
  disclaimer: string;
  resolveText: (msg: Conversation['messages'][number]) => string;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const chars = Array.from(para);
    let line = '';
    for (const ch of chars) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

export function downloadLetterMarkdown(convo: Conversation, opts: LetterExportOptions) {
  const isEn = opts.locale === 'en';
  const lines: string[] = [
    `# ${opts.brand} · ${isEn ? 'Letter Archive' : '信件记录'}`,
    '',
    `> ${opts.dateLabel}`,
    '',
  ];

  convo.messages.forEach(msg => {
    const speaker = msg.role === 'user' ? opts.userLabel : opts.replyLabel;
    const text = opts.resolveText(msg);
    lines.push(`### ${speaker}`);
    lines.push('');
    lines.push(text);
    lines.push('');
  });

  lines.push('---');
  lines.push(`*${opts.disclaimer}*`);

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mindbridge-letter-${new Date().toISOString().slice(0, 10)}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadLetterPng(convo: Conversation, opts: LetterExportOptions) {
  const W = 1080;
  const padX = 88;
  const innerPad = 48;
  const bubbleMaxW = W - padX * 2 - innerPad * 2 - 44;
  const fontStack = '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif';

  // Measure layout on a scratch canvas first so height fits the messages cleanly
  const scratch = document.createElement('canvas');
  const mctx = scratch.getContext('2d');
  if (!mctx) return;
  mctx.font = `400 24px ${fontStack}`;

  // Include up to the latest 6 messages so the exported image stays crisp & shareable
  const slice = convo.messages.slice(-6);
  const blocks = slice.map(msg => {
    const text = opts.resolveText(msg);
    const wrapped = wrapText(mctx, text, bubbleMaxW).slice(0, 14);
    const height = 44 + wrapped.length * 38 + 28;
    return {
      role: msg.role,
      label: msg.role === 'user' ? opts.userLabel : opts.replyLabel,
      lines: wrapped,
      height,
    };
  });

  const headerH = 228;
  const footerH = 126;
  const bodyH = blocks.reduce((sum, b) => sum + b.height + 24, 0);
  const H = Math.max(760, Math.min(2600, headerH + bodyH + footerH));

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dark = opts.dark;
  const bg = dark ? '#111716' : '#f5f7f6';
  const cardBg = dark ? '#18211f' : '#ffffff';
  const fg = dark ? '#ebf2ef' : '#18221f';
  const muted = dark ? '#98a9a3' : '#5f6f6a';
  const border = dark ? 'rgba(235,242,239,0.1)' : 'rgba(24,34,31,0.08)';
  const accent = dark ? '#58b6b2' : '#2d7a78';
  const accentSoft = dark ? 'rgba(88,182,178,0.16)' : '#e6f3f1';
  const userBg = dark ? '#1f2b29' : '#f7f9f8';
  const replyBg = dark ? 'rgba(88,182,178,0.11)' : '#f2f9f8';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(140, 90, 20, 140, 90, 520);
  glow.addColorStop(0, dark ? 'rgba(88,182,178,0.15)' : 'rgba(45,122,120,0.11)');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Outer letter frame
  roundRect(ctx, 56, 52, W - 112, H - 104, 34);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Brand pill & date
  ctx.fillStyle = accentSoft;
  roundRect(ctx, 104, 100, 260, 44, 22);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.font = `600 20px ${fontStack}`;
  ctx.fillText(opts.brand, 128, 129);

  ctx.fillStyle = muted;
  ctx.font = `500 20px ${fontStack}`;
  ctx.textAlign = 'right';
  ctx.fillText(opts.dateLabel, W - 104, 129);
  ctx.textAlign = 'left';

  // Subtle divider
  ctx.beginPath();
  ctx.moveTo(104, 174);
  ctx.lineTo(W - 104, 174);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Render message blocks
  let y = 204;
  for (const block of blocks) {
    if (y + block.height > H - footerH + 10) break;
    const isReply = block.role === 'assistant';
    const boxX = 104;
    const boxW = W - 208;

    roundRect(ctx, boxX, y, boxW, block.height, 22);
    ctx.fillStyle = isReply ? replyBg : userBg;
    ctx.fill();
    ctx.strokeStyle = isReply ? (dark ? 'rgba(88,182,178,0.28)' : 'rgba(45,122,120,0.2)') : border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Accent bar on left of assistant reply
    if (isReply) {
      roundRect(ctx, boxX + 2, y + 18, 5, block.height - 36, 3);
      ctx.fillStyle = accent;
      ctx.fill();
    }

    ctx.fillStyle = isReply ? accent : muted;
    ctx.font = `600 18px ${fontStack}`;
    ctx.fillText(block.label, boxX + 28, y + 34);

    ctx.fillStyle = fg;
    ctx.font = `400 24px ${fontStack}`;
    block.lines.forEach((line, i) => {
      ctx.fillText(line, boxX + 28, y + 72 + i * 38);
    });

    y += block.height + 24;
  }

  // Footer
  ctx.fillStyle = muted;
  ctx.font = `400 18px ${fontStack}`;
  ctx.fillText(opts.disclaimer, 104, H - 86);

  const link = document.createElement('a');
  link.download = `mindbridge-letter-${new Date().toISOString().slice(0, 10)}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
