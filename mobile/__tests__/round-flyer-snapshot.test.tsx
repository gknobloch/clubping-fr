import { render } from '@testing-library/react-native'
import { PixelRatio, Platform, StyleSheet } from 'react-native'
import { flyerSnapshot, RoundFlyer } from '@/components/RoundFlyer'
import type { FlyerLayout } from '@shared/lib/roundShare'

// ---------------------------------------------------------------------------
// The journée flyer's PNG (#783). react-native-svg's `toDataURL` fits the
// viewBox to the size the view is LAID OUT at, then paints into a canvas of
// the size asked for: laid out as the 104 pt thumbnail, the flyer came out
// as a 104 pt picture in the top-left corner of a 1080 px blank. Jest has no
// native snapshot, so what is pinned is the geometry that avoids it.
// ---------------------------------------------------------------------------

describe('flyerSnapshot', () => {
  it('lays the svg out at the export size, in points', () => {
    expect(flyerSnapshot(1080, 3, 'ios').layoutSize).toBe(360)
    expect(flyerSnapshot(1080, 2.625, 'android').layoutSize * 2.625).toBeCloseTo(1080)
  })

  it('asks iOS in points — it renders at the screen scale — and Android in pixels', () => {
    expect(flyerSnapshot(1080, 3, 'ios').options).toEqual({ width: 360, height: 360 })
    expect(flyerSnapshot(1080, 2, 'ios').options).toEqual({ width: 540, height: 540 })
    expect(flyerSnapshot(1080, 2.625, 'android').options).toEqual({ width: 1080, height: 1080 })
  })
})

describe('RoundFlyer', () => {
  const layout: FlyerLayout = { size: 1080, shapes: [] } as unknown as FlyerLayout

  it('is laid out at the export size and only shown at the thumbnail size', () => {
    const { getByTestId, UNSAFE_root } = render(
      <RoundFlyer layout={layout} displaySize={104} logoUri={null} />,
    )
    const frame = StyleSheet.flatten(getByTestId('round-flyer').props.style)
    expect(frame).toMatchObject({ width: 104, height: 104, overflow: 'hidden' })

    const { layoutSize } = flyerSnapshot(1080, PixelRatio.get(), Platform.OS)
    const svg = UNSAFE_root.findAll((n) => n.props.viewBox === '0 0 1080 1080')[0]
    expect(svg.props.width).toBe(layoutSize)
    expect(svg.props.height).toBe(layoutSize)
    const style = StyleSheet.flatten(svg.props.style)
    expect(style.transform).toEqual([{ scale: 104 / layoutSize }])
    // Centred, so the centre-origin scale lands it exactly inside the frame.
    expect(style.left).toBe((104 - layoutSize) / 2)
    expect(style.top).toBe((104 - layoutSize) / 2)
  })
})
