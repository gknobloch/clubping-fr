import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react'
import { PixelRatio, Platform, View } from 'react-native'
import Svg, {
  Circle, ClipPath, Defs, G, Image as SvgImage, Line, LinearGradient, Path, Rect, Stop, Text as SvgText, TSpan,
} from 'react-native-svg'
import { displayFonts, fonts } from '@/constants/typography'
import type { FlyerLayout, FlyerShape, FlyerSpan, FlyerWeight } from '@shared/lib/roundShare'

/**
 * The app's interpreter for a journée flyer (#783): the shapes of
 * `roundFlyerLayout`, drawn with react-native-svg — the web draws the same
 * ones on a canvas (`src/components/roundFlyerCanvas.ts`).
 *
 * `toPng` is react-native-svg's own snapshot (`toDataURL`), native in every
 * binary that draws an SVG — no module of its own, so it reaches older
 * binaries through an update.
 *
 * **The snapshot draws at the size the view is laid out at**, whatever size
 * it is asked for: both platforms fit the viewBox to the view's own bounds
 * (iOS `[self bounds]`, Android `getWidth()`), then paint into a canvas of
 * the requested size. Laid out as the 104 pt thumbnail, the flyer came out
 * as a 104 pt picture in the corner of a 1080 px blank. So the `Svg` is laid
 * out at the export size (`flyerSnapshot`) and only *shown* small, through a
 * scale transform — which moves neither its bounds nor its width.
 */
/**
 * The point size to lay the `Svg` out at, and the options to snapshot it
 * with, for a PNG of exactly `size` pixels. iOS reads the options in points
 * and renders at the screen's scale; Android reads them in pixels.
 */
export function flyerSnapshot(
  size: number,
  pixelRatio: number,
  os: string,
): { layoutSize: number; options: { width: number; height: number } } {
  const layoutSize = size / pixelRatio
  const side = os === 'ios' ? layoutSize : size
  return { layoutSize, options: { width: side, height: side } }
}

export interface RoundFlyerHandle {
  /** The flyer as a base64 PNG, at its full size whatever size it is shown at. */
  toPng: () => Promise<string>
}

/** Font *files*, not weights: Android smears a regular cut asked to be bold. */
function family(font: 'display' | 'body', weight: FlyerWeight): string {
  if (font === 'display') return weight >= 700 ? displayFonts.bold : displayFonts.semiBold
  return { 400: fonts.regular, 500: fonts.medium, 600: fonts.semiBold, 700: fonts.bold, 800: fonts.extraBold }[weight]
}

/**
 * A space at either end of a span: react-native-svg trims it, which would
 * glue « PPA Rixheim 1 » to « vs ». A no-break space survives.
 */
function keepEdgeSpaces(text: string): string {
  return text.replace(/^ /, ' ').replace(/ $/, ' ')
}

function shapeElement(shape: FlyerShape, index: number, size: number, logoUri: string | null, onLogoLoad?: () => void) {
  switch (shape.kind) {
    case 'background':
      return <Rect key={index} x={0} y={0} width={size} height={size} fill="url(#flyer-bg)" />
    case 'path': {
      const transform = `translate(${shape.x ?? 0} ${shape.y ?? 0}) scale(${shape.scale ?? 1})`
      return (
        <Path
          key={index}
          d={shape.d}
          fill={shape.fill ?? 'none'}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          opacity={shape.opacity}
          transform={transform}
        />
      )
    }
    case 'rect':
      return <Rect key={index} x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.r} ry={shape.r} fill={shape.fill} />
    case 'line':
      return (
        <Line key={index} x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} stroke={shape.stroke} strokeWidth={shape.width} strokeLinecap="round" />
      )
    case 'text':
      return (
        <SvgText key={index} x={shape.x} y={shape.y} fontSize={shape.size} textAnchor={shape.anchor}>
          {shape.spans.map((s: FlyerSpan, i) => (
            <TSpan key={i} fontFamily={family(shape.font, s.weight)} fontStyle={s.italic ? 'italic' : 'normal'} fill={s.color}>
              {keepEdgeSpaces(s.text)}
            </TSpan>
          ))}
        </SvgText>
      )
    case 'logo': {
      if (!logoUri) return null
      const r = shape.size / 2
      const inner = shape.size * 0.8
      return (
        <G key={index}>
          <Circle cx={shape.x + r} cy={shape.y + r} r={r} fill="#ffffff" />
          <SvgImage
            x={shape.x + r - inner / 2}
            y={shape.y + r - inner / 2}
            width={inner}
            height={inner}
            href={{ uri: logoUri }}
            preserveAspectRatio="xMidYMid meet"
            clipPath="url(#flyer-logo)"
            onLoad={onLogoLoad}
          />
        </G>
      )
    }
  }
}

export const RoundFlyer = forwardRef<RoundFlyerHandle, {
  layout: FlyerLayout
  /** Shown at this size; the PNG is always the layout's own. */
  displaySize: number
  logoUri: string | null
  onLogoLoad?: () => void
}>(function RoundFlyer({ layout, displaySize, logoUri, onLogoLoad }, ref) {
  const svg = useRef<Svg>(null)
  const { size, shapes } = layout
  const logo = shapes.find((s): s is Extract<FlyerShape, { kind: 'logo' }> => s.kind === 'logo')
  const bg = shapes.find((s): s is Extract<FlyerShape, { kind: 'background' }> => s.kind === 'background')
  const { layoutSize, options } = useMemo(() => flyerSnapshot(size, PixelRatio.get(), Platform.OS), [size])
  // Centred on the frame, so the default (centre) transform origin lands it
  // exactly inside.
  const offset = (displaySize - layoutSize) / 2

  useImperativeHandle(ref, () => ({
    toPng: () =>
      new Promise<string>((resolve, reject) => {
        const node = svg.current
        if (!node?.toDataURL) {
          reject(new Error('no svg'))
          return
        }
        node.toDataURL((base64) => resolve(base64), options)
      }),
  }), [options])

  return (
    <View style={{ width: displaySize, height: displaySize, overflow: 'hidden' }} testID="round-flyer">
      <Svg
        ref={svg}
        width={layoutSize}
        height={layoutSize}
        viewBox={`0 0 ${size} ${size}`}
        style={{ position: 'absolute', left: offset, top: offset, transform: [{ scale: displaySize / layoutSize }] }}
      >
        <Defs>
          {/* The canvas's gradient: from the top, leaning a little to the right. */}
          <LinearGradient id="flyer-bg" x1="0" y1="0" x2={size * 0.3} y2={size} gradientUnits="userSpaceOnUse">
            {(bg?.stops ?? []).map((s, i) => <Stop key={i} offset={s.offset} stopColor={s.color} />)}
          </LinearGradient>
          {logo ? (
            <ClipPath id="flyer-logo">
              <Circle cx={logo.x + logo.size / 2} cy={logo.y + logo.size / 2} r={logo.size / 2} />
            </ClipPath>
          ) : null}
        </Defs>
        {shapes.map((shape, i) => shapeElement(shape, i, size, logoUri, onLogoLoad))}
      </Svg>
    </View>
  )
})
