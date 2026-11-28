// The web's interpreter for a journée flyer (#783): draws the shapes of
// `roundFlyerLayout` on a canvas and hands back a PNG. The app draws the same
// shapes with react-native-svg (`mobile/components/RoundFlyer.tsx`).
import type { FlyerLayout, FlyerShape, FlyerSpan } from '@/lib/roundShare'

const FAMILY = { display: 'Outfit', body: '"DM Sans"' } as const

function font(span: Pick<FlyerSpan, 'weight' | 'italic'>, size: number, family: string): string {
  return `${span.italic ? 'italic ' : ''}${span.weight} ${size}px ${family}, system-ui, sans-serif`
}

/**
 * The page's fonts, loaded before drawing: a canvas does not wait for a web
 * font, it draws in the fallback and never redraws.
 */
async function loadFonts(): Promise<void> {
  if (!document.fonts?.load) return
  await Promise.all(
    ['800 40px Outfit', '700 40px Outfit', 'italic 700 40px Outfit', '500 40px Outfit',
      '400 40px "DM Sans"', 'italic 400 40px "DM Sans"', '500 40px "DM Sans"', '700 40px "DM Sans"',
      'italic 600 40px "DM Sans"'].map((f) => document.fonts.load(f).catch(() => [])),
  )
}

function drawText(ctx: CanvasRenderingContext2D, shape: Extract<FlyerShape, { kind: 'text' }>) {
  const family = FAMILY[shape.font]
  const measure = (size: number) =>
    shape.spans.map((s) => {
      ctx.font = font(s, size, family)
      return ctx.measureText(s.text).width
    })
  let size = shape.size
  let widths = measure(size)
  let total = widths.reduce((a, b) => a + b, 0)
  // The layout fitted the line on an estimate; a canvas can measure, so it
  // finishes the job if the estimate fell short.
  if (total > shape.maxWidth) {
    size = (size * shape.maxWidth) / total
    widths = measure(size)
    total = widths.reduce((a, b) => a + b, 0)
  }
  let x = shape.anchor === 'start' ? shape.x : shape.anchor === 'middle' ? shape.x - total / 2 : shape.x - total
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  shape.spans.forEach((s, i) => {
    ctx.font = font(s, size, family)
    ctx.fillStyle = s.color
    ctx.fillText(s.text, x, shape.y)
    x += widths[i]
  })
}

function drawShape(ctx: CanvasRenderingContext2D, shape: FlyerShape, size: number, logo: CanvasImageSource | null) {
  ctx.save()
  switch (shape.kind) {
    case 'background': {
      const g = ctx.createLinearGradient(0, 0, size * 0.3, size)
      for (const s of shape.stops) g.addColorStop(s.offset, s.color)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, size, size)
      break
    }
    case 'path': {
      ctx.translate(shape.x ?? 0, shape.y ?? 0)
      ctx.scale(shape.scale ?? 1, shape.scale ?? 1)
      ctx.globalAlpha = shape.opacity ?? 1
      const p = new Path2D(shape.d)
      if (shape.fill) {
        ctx.fillStyle = shape.fill
        ctx.fill(p)
      }
      if (shape.stroke) {
        ctx.strokeStyle = shape.stroke
        ctx.lineWidth = shape.strokeWidth ?? 1
        ctx.stroke(p)
      }
      break
    }
    case 'rect': {
      ctx.beginPath()
      ctx.roundRect(shape.x, shape.y, shape.w, shape.h, shape.r)
      ctx.fillStyle = shape.fill
      ctx.fill()
      break
    }
    case 'line': {
      ctx.beginPath()
      ctx.moveTo(shape.x1, shape.y1)
      ctx.lineTo(shape.x2, shape.y2)
      ctx.strokeStyle = shape.stroke
      ctx.lineWidth = shape.width
      ctx.lineCap = 'round'
      ctx.stroke()
      break
    }
    case 'text':
      drawText(ctx, shape)
      break
    case 'logo': {
      if (!logo) break
      const r = shape.size / 2
      ctx.beginPath()
      ctx.arc(shape.x + r, shape.y + r, r, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.clip()
      // Contained, never cropped — a logo is the club's own drawing.
      const w = 'width' in logo ? Number(logo.width) : shape.size
      const h = 'height' in logo ? Number(logo.height) : shape.size
      const inner = shape.size * 0.8
      const k = Math.min(inner / w, inner / h)
      ctx.drawImage(logo, shape.x + r - (w * k) / 2, shape.y + r - (h * k) / 2, w * k, h * k)
      break
    }
  }
  ctx.restore()
}

/**
 * The flyer as a PNG, or null where there is no canvas to draw it on.
 *
 * The layout is built once the logo is known to decode: a logo that fails is
 * a header with the name alone, not a name pushed aside for a hole.
 */
export async function renderRoundFlyer(
  build: (hasLogo: boolean) => FlyerLayout,
  logo: Blob | null,
): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx || typeof Path2D === 'undefined') return null
  let image: ImageBitmap | null = null
  if (logo) {
    try {
      image = await createImageBitmap(logo)
    } catch {
      image = null
    }
  }
  const layout = build(image !== null)
  canvas.width = layout.size
  canvas.height = layout.size
  await loadFonts()
  for (const shape of layout.shapes) drawShape(ctx, shape, layout.size, image)
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
}
